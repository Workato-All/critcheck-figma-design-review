import type { FigmaNode, FigmaPrototypeAction } from "./types.js";

const SCREEN_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"]);

export interface PrototypeStartPoint {
  nodeId: string;
  screenId: string | null;
  name: string;
}
export interface PrototypeEdge {
  sourceNodeId: string;
  sourceNodeName: string;
  sourceScreenId: string | null;
  trigger: string;
  action: string;
  navigation?: string;
  destinationNodeId: string | null;
  destinationScreenId: string | null;
  url?: string;
}

export interface PrototypeGraph {
  startPoints: PrototypeStartPoint[];
  edges: PrototypeEdge[];
  screens: Array<{ id: string; name: string }>;
  reachableScreenIds: string[];
  unreachableScreenIds: string[];
  screensWithoutOutgoingTransitions: string[];
  summary: {
    starts: number;
    screens: number;
    connections: number;
    branchingScreens: number;
    unreachableScreens: number;
    screensWithoutOutgoingTransitions: number;
  };
}

function actionDestination(action: FigmaPrototypeAction): string | null {
  return action.destinationId ?? action.destinationNodeId ?? null;
}

function triggerLabel(trigger: { type?: string; delay?: number } | undefined): string {
  if (!trigger?.type) return "UNKNOWN";
  return trigger.delay === undefined ? trigger.type : `${trigger.type} (${trigger.delay}ms)`;
}

/** Build a screen-level prototype graph while preserving the element-level
 * source anchors. The graph is evidence, not a defect detector: a screen with
 * no outgoing connection may be a valid terminal state. */
export function buildPrototypeGraph(root: FigmaNode, scopeNodeId?: string | null): PrototypeGraph {
  const nodeToScreen = new Map<string, string | null>();
  const nodes = new Map<string, FigmaNode>();
  const screens = new Map<string, string>();

  const index = (node: FigmaNode, enclosingScreen: string | null) => {
    const screen = enclosingScreen ?? (SCREEN_TYPES.has(node.type) ? node.id : null);
    nodes.set(node.id, node);
    nodeToScreen.set(node.id, screen);
    if (screen === node.id) screens.set(node.id, node.name);
    for (const child of node.children ?? []) index(child, screen);
  };
  index(root, null);

  let scopedNodeIds: Set<string> | null = null;
  let scopedScreenIds: Set<string> | null = null;
  if (scopeNodeId && nodes.has(scopeNodeId)) {
    scopedNodeIds = new Set<string>();
    const collect = (node: FigmaNode) => {
      scopedNodeIds!.add(node.id);
      for (const child of node.children ?? []) collect(child);
    };
    collect(nodes.get(scopeNodeId)!);
    const descendantScreens = [...screens.keys()].filter((id) => scopedNodeIds!.has(id));
    const containingScreen = nodeToScreen.get(scopeNodeId);
    scopedScreenIds = new Set(
      descendantScreens.length
        ? descendantScreens
        : containingScreen ? [containingScreen] : [],
    );
  }

  const edges: PrototypeEdge[] = [];
  const dedup = new Set<string>();
  const addEdge = (
    source: FigmaNode,
    trigger: string,
    action: FigmaPrototypeAction,
  ) => {
    const destinationNodeId = actionDestination(action);
    const destinationScreenId = destinationNodeId
      ? (nodeToScreen.get(destinationNodeId) ?? null)
      : null;
    const edge: PrototypeEdge = {
      sourceNodeId: source.id,
      sourceNodeName: source.name,
      sourceScreenId: nodeToScreen.get(source.id) ?? null,
      trigger,
      action: action.type ?? "UNKNOWN",
      ...(action.navigation ? { navigation: action.navigation } : {}),
      destinationNodeId,
      destinationScreenId,
      ...(action.url ? { url: action.url } : {}),
    };
    const key = [
      edge.sourceNodeId,
      edge.trigger,
      edge.action,
      edge.navigation ?? "",
      edge.destinationNodeId ?? "",
      edge.url ?? "",
    ].join("|");
    if (!dedup.has(key)) {
      dedup.add(key);
      edges.push(edge);
    }
  };

  for (const node of nodes.values()) {
    for (const reaction of node.reactions ?? []) {
      const actions = reaction.actions?.length
        ? reaction.actions
        : reaction.action
          ? [reaction.action]
          : [];
      for (const action of actions) addEdge(node, triggerLabel(reaction.trigger), action);
    }
    if (node.transitionNodeID) {
      addEdge(node, "LEGACY_TRANSITION", {
        type: "NAVIGATE",
        destinationId: node.transitionNodeID,
      });
    }
  }

  const filteredEdges = scopedScreenIds
    ? edges.filter((edge) => edge.sourceScreenId && scopedScreenIds!.has(edge.sourceScreenId))
    : edges;

  const startPoints = (root.flowStartingPoints ?? [])
    .map((start) => ({
      nodeId: start.nodeId,
      screenId: nodeToScreen.get(start.nodeId) ?? null,
      name: start.name,
    }))
    .filter((start) => !scopedScreenIds || Boolean(
      (start.screenId && scopedScreenIds.has(start.screenId)) || scopedNodeIds?.has(start.nodeId),
    ));

  const outgoing = new Map<string, Set<string>>();
  for (const edge of filteredEdges) {
    if (!edge.sourceScreenId) continue;
    if (!outgoing.has(edge.sourceScreenId)) outgoing.set(edge.sourceScreenId, new Set());
    if (edge.destinationScreenId) outgoing.get(edge.sourceScreenId)!.add(edge.destinationScreenId);
  }

  const reachable = new Set<string>();
  const queue = startPoints.map((s) => s.screenId).filter((id): id is string => Boolean(id));
  while (queue.length) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const destination of outgoing.get(id) ?? []) {
      if (!reachable.has(destination)) queue.push(destination);
    }
  }

  const screenIds = [...screens.keys()].filter((id) => !scopedScreenIds || scopedScreenIds.has(id));
  const unreachableScreenIds = startPoints.length
    ? screenIds.filter((id) => !reachable.has(id))
    : [];
  const screensWithoutOutgoingTransitions = screenIds.filter(
    (id) => !filteredEdges.some((edge) => edge.sourceScreenId === id),
  );
  const branchingScreens = [...outgoing.values()].filter((destinations) => destinations.size > 1).length;

  return {
    startPoints,
    edges: filteredEdges,
    screens: [...screens]
      .filter(([id]) => !scopedScreenIds || scopedScreenIds.has(id))
      .map(([id, name]) => ({ id, name })),
    reachableScreenIds: [...reachable].filter((id) => !scopedScreenIds || scopedScreenIds.has(id)),
    unreachableScreenIds,
    screensWithoutOutgoingTransitions,
    summary: {
      starts: startPoints.length,
      screens: screenIds.length,
      connections: filteredEdges.length,
      branchingScreens,
      unreachableScreens: unreachableScreenIds.length,
      screensWithoutOutgoingTransitions: screensWithoutOutgoingTransitions.length,
    },
  };
}
