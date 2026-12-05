import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { type Locale, type LocalizedText, LOCALE_COOKIE, cookieValue, isLocalized, negotiateLocale, tx } from "@/i18n/locales";
import type { z } from "zod";
import { DomainFailure, toDomainError } from "./errors";

/**
 * Infra comum das rotas `/api/v1` (02 §configuração, privacidade):
 * - acesso por loopback: Host fora da lista é recusado (defesa contra DNS rebinding);
 * - mutações validam a origem (Origin/Sec-Fetch-Site) contra CSRF;
 * - erros estruturados `{code, message, details, jobId?}` com status do código.
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
export const MAX_JSON_BYTES = 1024 * 1024;

function allowedHosts(): Set<string> {
  const extra = (process.env.PIXELFORGE_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean);
  return new Set([...LOOPBACK_HOSTS, ...extra]);
}

function hostname(host: string): string {
  return host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!;
}

function checkRequestOrigin(req: FastifyRequest): void {
  const host = req.headers.host ?? "";
  if (!allowedHosts().has(hostname(host))) {
    throw new HttpError(403, "forbidden_host", tx("Host não autorizado: o Studio atende apenas no endereço local", "Host not allowed: the Studio only serves its local address"));
  }
  if (req.method === "GET" || req.method === "HEAD") return;
  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new HttpError(403, "forbidden_origin", tx("Requisição de outra origem recusada", "Cross-origin request refused"));
  }
  const origin = req.headers.origin;
  if (origin && origin !== "null") {
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      /* origem malformada */
    }
    if (originHost !== host) throw new HttpError(403, "forbidden_origin", tx("Requisição de outra origem recusada", "Cross-origin request refused"));
  }
}

/** Erro de transporte (host, origem, tamanho). Como `DomainFailure`: mensagem bilíngue, `Error.message` em português. */
export class HttpError extends Error {
  readonly messages: LocalizedText | null;

  constructor(
    readonly status: number,
    readonly code: string,
    message: string | LocalizedText,
  ) {
    super(isLocalized(message) ? message["pt-BR"] : message);
    this.messages = isLocalized(message) ? message : null;
  }

  toJSON(locale?: Locale): { code: string; message: string; messages?: LocalizedText } {
    return { code: this.code, message: locale && this.messages ? this.messages[locale] : this.message, ...(this.messages ? { messages: this.messages } : {}) };
  }
}

export function readJson<T>(req: FastifyRequest, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(req.body === undefined ? {} : req.body);
  if (!parsed.success) {
    throw new DomainFailure("validation_failed", tx("Campos inválidos", "Invalid fields"), {
      issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.map(String), message: i.message })),
    });
  }
  return parsed.data;
}

function localeOf(req: FastifyRequest): Locale {
  return negotiateLocale(cookieValue(req.headers.cookie, LOCALE_COOKIE), req.headers["accept-language"]);
}

export function configureHttp(app: FastifyInstance): void {
  const token = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN;
  if (token !== undefined && !/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw new Error("Invalid PixelForge API access token");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const expected = token && digest(`Bearer ${token}`);
  app.addHook("onRequest", async (req) => {
    checkRequestOrigin(req);
    if (expected && !timingSafeEqual(expected, digest(req.headers.authorization ?? ""))) {
      throw new HttpError(401, "authentication_required", "A valid PixelForge API access token is required");
    }
  });

  // Os clientes anteriores podiam enviar JSON sem declarar Content-Type.
  const parseJson = app.getDefaultJsonParser("error", "error");
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "string" }, (req, body, done) => {
    if (body === "") return done(null, undefined);
    parseJson(req, body.toString(), (error, parsed) => {
      if (error) {
        done(new DomainFailure("validation_failed", tx("Corpo não é JSON válido", "Body is not valid JSON")));
      } else {
        done(null, parsed);
      }
    });
  });

  app.setErrorHandler((error, req, reply) => {
    const locale = localeOf(req);
    if (error instanceof HttpError) return reply.code(error.status).send(error.toJSON(locale));
    if (error instanceof Error && "code" in error && error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      const tooLarge = new HttpError(413, "payload_too_large", tx("Corpo da requisição grande demais", "Request body too large"));
      return reply.code(tooLarge.status).send(tooLarge.toJSON(locale));
    }
    const failure = toDomainError(error);
    if (failure.code === "internal") req.log.error({ err: error }, "Request failed");
    // Recurso de outro projeto responde como inexistente.
    const body = failure.code === "cross_project_reference" ? { ...failure.toJSON(locale), code: "not_found" } : failure.toJSON(locale);
    return reply.code(failure.status).send(body);
  });
}
