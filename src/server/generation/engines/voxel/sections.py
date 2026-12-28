"""Interpret a bounded subset of Python syntax as indexed horizontal pixel planes."""

import ast as A
import json
import math
import operator as O
import re
import sys


class Return(Exception):
    pass


class Stop(Exception):
    pass


class Skip(Exception):
    pass


chars = "0123456789ABCDEFGHIJKLMN"


def check(p, msg="limit"):
    if not p:
        raise ValueError(msg)


def interpret(v):
    code = v["code"]
    colors = v["palette"]
    check(
        2 <= len(colors) <= 24
        and all(re.fullmatch("#[0-9a-fA-F]{6}", x) for x in colors)
    )
    check(len(code) <= 14100)
    tree = A.parse(code)

    # The host owns layer allocation. Submitted functions can only paint the current plane.
    check(
        not any(isinstance(t, A.Name) and t.id == "layer" for t in A.walk(tree)),
        "layer is reserved",
    )
    check(
        any(isinstance(t, A.FunctionDef) and t.name == "section" for t in tree.body),
        "define section(z)",
    )
    check(
        all(isinstance(t, (A.Assign, A.FunctionDef)) for t in tree.body),
        "only constants and functions at top level",
    )
    height = v["height"]
    check(type(height) is int and 12 <= height <= 40, "height outside bounds")
    tree.body.extend(
        A.parse(
            "for z in range(" + str(height) + "):\n    layer()\n    section(z)"
        ).body
    )
    allowed = "Module FunctionDef arguments arg Return Assign AugAssign For If Expr Pass Break IsNot Is Continue BoolOp BinOp UnaryOp IfExp Dict Compare Call Constant Subscript Name List Tuple Load Store And Or Add Sub Mult Div FloorDiv Mod Pow USub UAdd Not Eq NotEq Lt LtE Gt GtE In NotIn Slice".split()
    for t in A.walk(tree):
        check(
            type(t).__name__ in allowed,
            "unsupported " + type(t).__name__ + " line " + str(getattr(t, "lineno", 0)),
        )
    env = {}
    defs = {}
    stack = []
    steps = 0
    line = 0

    def layer():
        check(len(stack) < 40, "max 40 layers")
        stack.append(["."] * 1024)

    def paint(x, y, s):
        nonlocal steps
        check(stack, "call layer first")
        check(type(s) == str, "use quoted color")
        x, y = int(x), int(y)
        steps += len(s)
        for j, c in enumerate(s):
            check(c in "." + chars[: len(colors)], "undefined palette " + c)
            if 0 <= x + j < 32 and 0 <= y < 32:
                k = x + j + 32 * y
                stack[-1][k] = c

    def fill(x, y, w, h, c, b=0, ellipse=False):
        w, h = int(w), int(h)
        check(w <= 96 and h <= 96 and type(c) == str and len(c) == 1, "size or color")
        if min(w, h) < 1:
            return
        for i in range(h):
            m = max(0, int(b) - min(i, h - 1 - i))
            if ellipse:
                m = 0
                while (
                    m < w
                    and ((2 * m + 1 - w) / w) ** 2 + ((2 * i + 1 - h) / h) ** 2 > 1
                ):
                    m += 1
            if w > 2 * m:
                paint(x + m, y + i, c * (w - 2 * m))

    def bounded(x):
        if type(x) in (float, int):
            check(abs(x) <= 10000000)
        elif x is not None and type(x) != bool:
            check(type(x) in (list, tuple, str, range, dict) and len(x) <= 256)
        return x

    def col(c):
        check(
            type(c) == int and -1 <= c < len(colors),
            "color must be integer -1 or 0.." + str(len(colors) - 1),
        )
        return "." if c == -1 else chars[c]

    def row(x, y, cs):
        check(type(cs) == list, "row needs list of color indices")
        paint(x, y, "".join(map(col, cs)))

    builtin = dict(
        layer=layer,
        px=lambda x, y, c: paint(x, y, col(c)),
        row=row,
        fill=lambda x, y, w, h, c, b=0: fill(x, y, w, h, col(c), b),
        oval=lambda x, y, w, h, c: fill(x, y, w, h, col(c), 0, True),
        get=lambda x, y: (
            chars.find(stack[-1][32 * y + x]) if 0 <= x < 32 and 0 <= y < 32 else -1
        ),
        range=range,
        enumerate=lambda x: list(enumerate(x)),
        min=min,
        max=max,
        len=len,
        abs=abs,
        int=int,
        round=round,
        sqrt=math.sqrt,
        sin=math.sin,
        cos=math.cos,
    )
    ops = {
        A.Is: O.is_,
        A.IsNot: O.is_not,
        A.Add: O.add,
        A.Sub: O.sub,
        A.Mult: O.mul,
        A.Div: O.truediv,
        A.FloorDiv: O.floordiv,
        A.Mod: O.mod,
        A.Pow: O.pow,
        A.USub: O.neg,
        A.UAdd: O.pos,
        A.Not: O.not_,
        A.Eq: O.eq,
        A.NotEq: O.ne,
        A.Lt: O.lt,
        A.Gt: O.gt,
        A.LtE: O.le,
        A.GtE: O.ge,
        A.In: lambda a, b: a in b,
        A.NotIn: lambda a, b: a not in b,
    }

    def calc(op, a, b):
        if isinstance(op, A.Mod):
            check(isinstance(a, (int, float)))
        if isinstance(op, A.Pow):
            check(type(b) in (int, float) and 0 <= b <= 8 and (a >= 0 or int(b) == b))
        if isinstance(op, A.Mult) and (
            type(a) in (list, str, tuple) or type(b) in (list, str, tuple)
        ):
            if type(a) == int:
                a, b = b, a
            check(type(b) == int and len(a) * b <= 256)
        return bounded(ops[type(op)](a, b))

    def val(t, e):
        nonlocal steps
        steps += 1
        check(steps < 5000000, "operation budget")
        f = lambda n: val(n, e)
        if isinstance(t, A.Constant):
            return bounded(t.value)
        if isinstance(t, A.Name):
            return e[t.id] if t.id in e else env[t.id]
        if isinstance(t, (A.List, A.Tuple)):
            return bounded(list(map(f, t.elts)))
        if isinstance(t, A.Dict):
            return bounded(dict(zip(map(f, t.keys), map(f, t.values))))
        if isinstance(t, A.BinOp):
            return calc(t.op, f(t.left), f(t.right))
        if isinstance(t, A.UnaryOp):
            return ops[type(t.op)](f(t.operand))
        if isinstance(t, A.IfExp):
            return f(t.body if f(t.test) else t.orelse)
        if isinstance(t, A.Subscript):
            return f(t.value)[f(t.slice)]
        if isinstance(t, A.Slice):
            return slice(*[f(i) if i else None for i in (t.lower, t.upper, t.step)])
        if isinstance(t, A.BoolOp):
            for q in t.values:
                r = f(q)
                if bool(r) == isinstance(t.op, A.Or):
                    break
            return r
        if isinstance(t, A.Compare):
            a = f(t.left)
            for op, b in zip(t.ops, t.comparators):
                b = f(b)
                if not ops[type(op)](a, b):
                    return False
                a = b
            return True
        if isinstance(t, A.Call):
            name = t.func.id
            args = list(map(f, t.args))
            if name in builtin:
                return bounded(builtin[name](*args))
            fn = defs[name]
            p = fn.args
            check(
                len(p.args) - len(p.defaults) <= len(args) <= len(p.args),
                "argument count",
            )
            if len(args) < len(p.args):
                args += list(map(f, p.defaults[len(args) - len(p.args) :]))
            try:
                run(fn.body, dict(zip([a.arg for a in p.args], args)))
            except Return as r:
                return r.args[0]
            return None
        raise ValueError("unsupported expression")

    def assign(t, x, e):
        if isinstance(t, A.Name):
            e[t.id] = x
        else:
            for a, b in zip(t.elts, x, strict=True):
                assign(a, b, e)

    def run(body, e):
        nonlocal line, steps
        for t in body:
            steps += 1
            line = t.lineno
            check(steps < 5000000, "operation budget")
            if isinstance(t, A.FunctionDef):
                check(t.name not in builtin, "reserved function " + t.name)
                defs[t.name] = t
            elif isinstance(t, A.Assign):
                v = val(t.value, e)
                for dst in t.targets:
                    assign(dst, v, e)
            elif isinstance(t, A.AugAssign):
                assign(t.target, calc(t.op, val(t.target, e), val(t.value, e)), e)
            elif isinstance(t, A.If):
                run(t.body if val(t.test, e) else t.orelse, e)
            elif isinstance(t, A.For):
                for x in val(t.iter, e):
                    steps += 1
                    check(steps < 5000000, "loop budget")
                    assign(t.target, x, e)
                    try:
                        run(t.body, e)
                    except Skip:
                        continue
                    except Stop:
                        break
            elif isinstance(t, A.Expr):
                val(t.value, e)
            elif isinstance(t, A.Break):
                raise Stop
            elif isinstance(t, A.Continue):
                raise Skip
            elif isinstance(t, A.Return):
                raise Return(val(t.value, e) if t.value else None)
            elif not isinstance(t, A.Pass):
                raise ValueError("invalid statement")

    try:
        run(tree.body, env)
    except Exception as ex:
        raise ValueError(
            "line " + str(line) + " " + type(ex).__name__ + " " + str(ex)[:100]
        )
    check(
        stack and all(any(c != "." for c in row) for row in stack),
        "missing/empty layer",
    )
    return bytes(chars.find(c) + 1 for row in stack for c in row)


if __name__ == "__main__":
    try:
        p = json.loads(sys.stdin.buffer.read(65537).decode("utf8"))
        height = p["height"]
        check(12 <= height <= 40)
        data = interpret(p)
        check(len(data) == 1024 * height)
        sys.stdout.buffer.write(data)
    except Exception as e:
        print(str(e)[:160], file=sys.stderr)
        sys.exit(1)
