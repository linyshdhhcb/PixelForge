"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

// A workspace can show dozens of destinations. Warm only the one the user is approaching.
export function IntentLink({ href, prefetch, onMouseEnter, onFocus, ...rest }: ComponentProps<typeof Link>) {
  const [target, setTarget] = useState<typeof href>();
  return <Link {...rest} href={href} prefetch={target === href ? prefetch ?? null : false}
    onMouseEnter={event => { onMouseEnter?.(event); setTarget(href); }}
    onFocus={event => { onFocus?.(event); setTarget(href); }} />;
}
