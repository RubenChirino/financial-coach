import { NextResponse } from "next/server";

/**
 * Public liveness check. `app` names this application, so the one-click
 * launchers open the browser only once *this* app answers on the port, not
 * whatever else might be listening there.
 */
export async function GET() {
  return NextResponse.json({ app: "financial-coach", status: "ok", version: "0.1.0" });
}
