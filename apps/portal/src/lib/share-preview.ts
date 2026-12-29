import type { SimulationContext } from '@ostrecht/shared/lib/portal/schema.ts';

/** Geteilte Inhalte erscheinen ohne den Simulationshinweis im Portalkopf. */
export function sharePreview({ title, teaser, simulationContext }: {
  title: string; teaser: string; simulationContext?: SimulationContext;
}) {
  if (!simulationContext) return undefined;
  const prefix = 'Politiksimulation · ';
  return {
    title: title.startsWith(prefix) ? title : prefix + title,
    description: `Politische Simulation des fiktiven Ostdeutschen Freistaates. ${teaser}`,
  };
}
