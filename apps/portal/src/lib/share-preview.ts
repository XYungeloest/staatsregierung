import type { SimulationContext } from '@ostrecht/shared/lib/portal/schema.ts';

/** Presse, RSS und Dossiers teilen denselben redaktionellen Wortlaut. */
export function sharePreview({ title, teaser, simulationContext }: {
  title: string; teaser: string; simulationContext?: SimulationContext;
}) {
  if (!simulationContext) return undefined;
  return { title, description: teaser };
}
