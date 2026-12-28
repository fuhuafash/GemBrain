import type {
  BridgeModelOption,
  BridgeModelState,
  BridgeModelStatePatch,
  BridgeSelectOption,
  BridgeThinkingOption,
} from './types.js';

function normalizeOptionKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function syncOptionSelection<T extends BridgeSelectOption>(
  options: T[] | undefined,
  current?: string,
): T[] | undefined {
  if (!options || options.length === 0 || !current?.trim()) {
    return options;
  }
  const norm = normalizeOptionKey(current);
  const matchIdx = options.findIndex(
    (opt) =>
      normalizeOptionKey(opt.name) === norm ||
      (opt.id !== undefined && normalizeOptionKey(opt.id) === norm),
  );
  if (matchIdx < 0) {
    return options;
  }
  return options.map((opt, idx) => ({
    ...opt,
    selected: idx === matchIdx,
  }));
}

export function mergeBridgeModelState(
  prev: BridgeModelState | undefined,
  patch: BridgeModelStatePatch,
): BridgeModelState {
  const prevModel = prev?.currentModel?.trim() || undefined;
  const patchModel =
    typeof patch.currentModel === 'string' && patch.currentModel.trim()
      ? patch.currentModel.trim()
      : undefined;
  const currentModel = patchModel ?? prevModel;
  const modelChanged = Boolean(
    prevModel &&
      currentModel &&
      normalizeOptionKey(prevModel) !== normalizeOptionKey(currentModel),
  );

  let availableModels: BridgeModelOption[] | undefined;
  if (Array.isArray(patch.availableModels) && patch.availableModels.length > 0) {
    availableModels = patch.availableModels;
  } else {
    availableModels = prev?.availableModels;
  }
  if (currentModel && availableModels && availableModels.length > 0) {
    availableModels = syncOptionSelection(availableModels, currentModel);
  }

  let availableThinkingLevels: BridgeThinkingOption[] | undefined;
  if (Array.isArray(patch.availableThinkingLevels)) {
    availableThinkingLevels = patch.availableThinkingLevels;
  } else if (!modelChanged) {
    availableThinkingLevels = prev?.availableThinkingLevels;
  }

  const clearedThinkingOptions =
    Array.isArray(patch.availableThinkingLevels) &&
    patch.availableThinkingLevels.length === 0;

  let currentThinkingLevel: string | undefined;
  if (typeof patch.currentThinkingLevel === 'string') {
    currentThinkingLevel = patch.currentThinkingLevel.trim() || undefined;
  } else if (!modelChanged && !clearedThinkingOptions) {
    currentThinkingLevel = prev?.currentThinkingLevel?.trim() || undefined;
  }

  if (
    currentThinkingLevel &&
    availableThinkingLevels &&
    availableThinkingLevels.length > 0
  ) {
    availableThinkingLevels = syncOptionSelection(
      availableThinkingLevels,
      currentThinkingLevel,
    );
  }

  return {
    ...(currentModel ? { currentModel } : {}),
    ...(availableModels !== undefined ? { availableModels } : {}),
    ...(currentThinkingLevel ? { currentThinkingLevel } : {}),
    ...(availableThinkingLevels !== undefined ? { availableThinkingLevels } : {}),
  };
}
