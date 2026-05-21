/**
 * PekpikFree LLM — Manual refresh API route.
 *
 * Triggers an immediate scrape of the GitHub README to update keys.
 */
import { NextResponse } from "next/server";
import { pekpikProvider } from "@/lib/pekpik/PekpikFreeLLMProvider.ts";

export async function POST() {
  try {
    const result = await pekpikProvider.getScraper().scrapeNow();
    return NextResponse.json({
      success: true,
      result,
    });
  } catch (error) {
    console.error("[PekpikRefresh] Error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to refresh Pekpik keys",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}