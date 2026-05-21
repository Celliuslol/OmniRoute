/**
 * PekpikFree LLM — Dashboard data provider.
 *
 * Aggregates metrics and status for the Pekpik provider dashboard.
 */
import { pekpikProvider } from "./PekpikFreeLLMProvider.ts";
import { getPekpikKeyMetrics } from "../db/pekpikKeys.ts";

export interface PekpikDashboardData {
  totalKeys: number;
  activeKeys: number;
  disabledKeys: number;
  rateLimitedKeys: number;
  expiredKeys: number;
  modelsWithKeys: number;
  keysPerModel: Record<string, number>;
  availableModels: string[];
  allPotentialModels: string[];
  lastUpdated: string;
}

export class PekpikDashboard {
  static async getDashboardData(): Promise<PekpikDashboardData> {
    const poolMetrics = pekpikProvider.getKeyPool().getMetrics();
    const dbMetrics = getPekpikKeyMetrics();
    const availableModels = pekpikProvider.getAvailableModels();
    const allPotentialModels = pekpikProvider.getAllPotentialModels();

    return {
      totalKeys: poolMetrics.totalKeys,
      activeKeys: poolMetrics.activeKeys,
      disabledKeys: poolMetrics.disabledKeys,
      rateLimitedKeys: poolMetrics.rateLimitedKeys,
      expiredKeys: poolMetrics.expiredKeys,
      modelsWithKeys: poolMetrics.modelsWithKeys,
      keysPerModel: poolMetrics.keysPerModel,
      availableModels,
      allPotentialModels,
      lastUpdated: new Date().toISOString(),
    };
  }

  static async getKeyDistribution() {
    const metrics = await this.getDashboardData();
    return {
      models: metrics.availableModels,
      keysPerModel: metrics.keysPerModel,
      totalActiveKeys: metrics.activeKeys,
    };
  }

  static async getHealthStatus() {
    const data = await this.getDashboardData();
    const healthScore =
      data.activeKeys > 10
        ? "excellent"
        : data.activeKeys > 5
        ? "good"
        : data.activeKeys > 0
        ? "degraded"
        : "critical";

    return {
      healthScore,
      activeKeys: data.activeKeys,
      totalKeys: data.totalKeys,
      modelsAvailable: data.modelsWithKeys,
    };
  }
}

export default PekpikDashboard;