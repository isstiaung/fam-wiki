import { buildGraph, type FamilyGraph } from '@/lib/family/graph'
import { kinship } from '@/lib/family/kinship'
import { loadFamily } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import type { LibTranslator } from '@/lib/translator'
import type { Viewer } from '@/lib/viewer'

/** The family graph as this viewer may see it (neutral view for members). */
export async function viewerGraph(viewer: Viewer): Promise<FamilyGraph> {
  return buildGraph(visibleFamily(await loadFamily(viewer.payload), viewer.role))
}

/** Short relationship labels ("மாமா", "you") for each person, if the viewer is in the tree. */
export function shortLabels(viewer: Viewer, graph: FamilyGraph, ids: Iterable<string>, t: LibTranslator) {
  const labels = new Map<string, string>()
  if (!viewer.personId) return labels
  for (const id of ids) {
    const result = kinship(graph, viewer.personId, id, viewer.language, {
      ...viewer.kinship,
      maxAlternatives: 0,
    })
    const text = result.self ? t('labels.you') : result.primary?.native
    if (text) labels.set(id, text)
  }
  return labels
}
