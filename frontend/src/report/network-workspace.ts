import { inject, ref, shallowRef, type InjectionKey, type Ref, type ShallowRef } from "vue";

import type { NetworkProjection } from "@/report/network";
import type { MappingLegend, NetworkMappings } from "@/report/network-mappings";

/** Shared graph data is published by the mounted renderer, with canonical identity intact. */
export interface NetworkWorkspace {
  projection: ShallowRef<NetworkProjection | null>;
  loading: Ref<boolean>;
  selectedNode: ShallowRef<string | null>;
  selectedEdge: ShallowRef<string | null>;
  mappings: Ref<NetworkMappings>;
  legends: ShallowRef<MappingLegend[]>;
  positions: ShallowRef<(() => ReadonlyMap<string, readonly [number, number]>) | null>;
}

export function emptyNetworkMappings(): NetworkMappings {
  return { nodeColor: null, nodeSize: null, edgeColor: null, edgeWidth: null };
}

export function createNetworkWorkspace(): NetworkWorkspace {
  return {
    projection: shallowRef(null),
    loading: ref(false),
    selectedNode: shallowRef(null),
    selectedEdge: shallowRef(null),
    mappings: ref(emptyNetworkMappings()),
    legends: shallowRef([]),
    positions: shallowRef(null),
  };
}

export const NetworkWorkspaceKey: InjectionKey<NetworkWorkspace> = Symbol("NetworkWorkspace");

export function useNetworkWorkspace(): NetworkWorkspace | null {
  return inject(NetworkWorkspaceKey, null);
}
