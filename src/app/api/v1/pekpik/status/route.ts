/**
 * PekpikFree LLM — Status API route.
 *
 * Returns current key pool metrics and health status.
 */
import { NextResponse } from "next/server";
import { pekpikProvider } from "@/lib/pekpik/PekpikFreeLLMProvider.ts";
import { getPekpikKeyMetrics } from "@/lib/db/pekpikKeys.ts";

export async function GET() {
  try {
    const poolMetrics = pekpikProvider.getKeyPool().getMetrics();
    const dbMetrics = getPekpikKeyMetrics();
    const availableModels = pekpikProvider.getAvailableModels();
    const allPotentialModels = pekpikProvider.getAllPotentialModels();

    return NextResponse.json({
      success: true,
      poolMetrics,
      dbMetrics,
      availableModels,
      allPotentialModels,
      lastScraped: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[PekpikStatus] Error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to fetch Pekpik status",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}