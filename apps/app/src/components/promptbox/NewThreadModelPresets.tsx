import { memo, useMemo } from "react";
import type { ReasoningLevel } from "@bb/domain";
import { cn } from "@bb/shared-ui/lib/utils";
import type { ProviderPickerOption } from "@/components/pickers/model-brand-prefix";

export interface ModelPresetEffortOption {
  readonly value: ReasoningLevel;
  readonly label: string;
  readonly title: string;
}

interface PresetModel {
  readonly role: string;
  readonly description: string;
  readonly modelTag: string;
  readonly model: string;
  readonly defaultReasoning: ReasoningLevel;
  readonly efforts: readonly ModelPresetEffortOption[];
}

export interface NewThreadModelPresetMode extends PresetModel {
  readonly id: "all-rounder" | "long-horizon";
  readonly label: string;
}

export interface NewThreadModelPreset extends PresetModel {
  readonly id: "neon" | "opus" | "astra" | "retard";
  readonly name: string;
  readonly providerId: string;
  readonly modes?: readonly NewThreadModelPresetMode[];
}

const astraDefault: PresetModel = {
  role: "All-rounder",
  description: "Fast everyday coding & tasks",
  modelTag: "Astra 6.2",
  model: "gpt-6.2-astra",
  defaultReasoning: "medium",
  efforts: [
    { value: "low", label: "Low", title: "Low reasoning" },
    { value: "medium", label: "Med", title: "Medium reasoning (default)" },
    { value: "high", label: "High", title: "High reasoning" },
    { value: "xhigh", label: "Extra", title: "Extra high reasoning" },
  ],
};

export const PRIMARY_MODEL_PRESETS: readonly NewThreadModelPreset[] = [
  {
    id: "neon",
    name: "Neon",
    role: "Thinking & planning",
    description: "Thinking, planning & orchestration",
    modelTag: "Gemini 4 Neon",
    providerId: "acp-antigravity",
    model: "gemini-4-neon",
    defaultReasoning: "medium",
    efforts: [
      { value: "low", label: "Low", title: "Low reasoning" },
      { value: "medium", label: "Med", title: "Medium reasoning (default)" },
      { value: "high", label: "High", title: "High reasoning" },
      { value: "xhigh", label: "Extra", title: "Extra high reasoning" },
    ],
  },
  {
    id: "opus",
    name: "Opus",
    role: "Design & long-horizon",
    description: "Creative, out-of-the-box thinking",
    modelTag: "Opus 5.5",
    providerId: "claude-code",
    model: "claude-opus-5-5",
    defaultReasoning: "medium",
    efforts: [
      { value: "low", label: "Low", title: "Low reasoning" },
      { value: "medium", label: "Med", title: "Medium reasoning (default)" },
      { value: "high", label: "High", title: "High reasoning" },
      { value: "max", label: "Max", title: "Maximum reasoning" },
    ],
  },
  {
    id: "astra",
    name: "Astra",
    providerId: "codex",
    ...astraDefault,
    modes: [
      { id: "all-rounder", label: astraDefault.role, ...astraDefault },
      {
        id: "long-horizon",
        label: "Long-horizon",
        role: "Long-horizon",
        description: "Deep autonomous multi-step work",
        modelTag: "Astra 6.3",
        model: "gpt-6.3-astra",
        defaultReasoning: "persistent",
        efforts: [
          { value: "high", label: "High", title: "High reasoning" },
          { value: "max", label: "Max", title: "Maximum reasoning" },
          { value: "ultra", label: "Ultra", title: "Ultra reasoning" },
          {
            value: "persistent",
            label: "Persist",
            title: "Persistent mode (default)",
          },
        ],
      },
    ],
  },
];

export const RETARD_MODEL_PRESET: NewThreadModelPreset = {
  id: "retard",
  name: "Retard",
  role: "Quick & simple",
  description: "Cheap, fast throwaway tasks",
  modelTag: "Sonnet 5.5",
  providerId: "claude-code",
  model: "claude-sonnet-5-5",
  defaultReasoning: "medium",
  efforts: [
    { value: "low", label: "Low", title: "Low reasoning" },
    { value: "medium", label: "Med", title: "Medium reasoning (default)" },
    { value: "high", label: "High", title: "High reasoning" },
  ],
};

export interface NewThreadModelPresetsProps {
  selectedProviderId: string;
  selectedModel: string;
  reasoningLevel: ReasoningLevel;
  providerOptions: readonly ProviderPickerOption[];
  disabled?: boolean;
  onSelect: (selection: {
    providerId: string;
    model: string;
    reasoningLevel: ReasoningLevel;
  }) => void;
}

function isPresetActive(
  preset: NewThreadModelPreset,
  selectedProviderId: string,
  selectedModel: string,
): boolean {
  return (
    selectedProviderId === preset.providerId &&
    (selectedModel === preset.model ||
      preset.modes?.some((mode) => mode.model === selectedModel) === true)
  );
}

function resolvePresetMode(
  preset: NewThreadModelPreset,
  selectedProviderId: string,
  selectedModel: string,
) {
  if (selectedProviderId === preset.providerId) {
    return (
      preset.modes?.find((mode) => mode.model === selectedModel) ??
      preset.modes?.[0]
    );
  }
  return preset.modes?.[0];
}

export const NewThreadModelPresets = memo(function NewThreadModelPresets({
  selectedProviderId,
  selectedModel,
  reasoningLevel,
  providerOptions,
  disabled = false,
  onSelect,
}: NewThreadModelPresetsProps) {
  const providersById = useMemo(() => {
    const map = new Map<string, ProviderPickerOption>();
    for (const option of providerOptions) {
      map.set(option.value, option);
    }
    return map;
  }, [providerOptions]);

  const hasKnownProviders = providerOptions.length > 0;
  const retardActive = isPresetActive(
    RETARD_MODEL_PRESET,
    selectedProviderId,
    selectedModel,
  );
  const retardProvider = providersById.get(RETARD_MODEL_PRESET.providerId);
  const retardUnavailable = hasKnownProviders && retardProvider === undefined;
  const RetardIcon = retardProvider?.icon;

  function renderModes(
    preset: NewThreadModelPreset,
    effective: PresetModel,
    mobile = false,
  ) {
    if (!preset.modes) return null;
    return (
      <div
        role="group"
        aria-label={`${preset.name} mode`}
        className={
          mobile
            ? "flex items-center gap-3 text-2xs"
            : "mt-0.5 flex h-[2.4em] items-center gap-3 text-[11px] max-sm:hidden"
        }
      >
        {preset.modes.map((mode) => {
          const current = mode.model === effective.model;
          return (
            <button
              key={mode.id}
              type="button"
              disabled={
                disabled ||
                (hasKnownProviders && !providersById.has(preset.providerId))
              }
              aria-pressed={current}
              title={mode.description}
              data-testid={`model-preset-${mobile ? "mobile-" : ""}mode-${preset.id}-${mode.id}`}
              className={cn(
                "whitespace-nowrap font-medium transition-colors",
                current
                  ? "text-foreground underline decoration-1 underline-offset-4"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={(event) => {
                event.stopPropagation();
                onSelect({
                  providerId: preset.providerId,
                  model: mode.model,
                  reasoningLevel:
                    selectedProviderId === preset.providerId &&
                    selectedModel === mode.model
                      ? reasoningLevel
                      : mode.defaultReasoning,
                });
              }}
            >
              {mode.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      data-testid="new-thread-model-presets"
      className="mt-5 w-full select-none max-md:mt-3"
      role="region"
      aria-label="Quick model presets"
    >
      <div
        className="grid grid-cols-3 gap-3 max-sm:gap-2"
        role="group"
        aria-label="Primary models"
      >
        {PRIMARY_MODEL_PRESETS.map((preset) => {
          const active = isPresetActive(
            preset,
            selectedProviderId,
            selectedModel,
          );
          const provider = providersById.get(preset.providerId);
          const unavailable = hasKnownProviders && provider === undefined;
          const cardDisabled = disabled || unavailable;
          const ProviderIcon = provider?.icon;
          const effective =
            resolvePresetMode(preset, selectedProviderId, selectedModel) ??
            preset;
          const displayedEffort = active
            ? reasoningLevel
            : effective.defaultReasoning;

          return (
            <div
              key={preset.id}
              data-testid={`model-preset-card-${preset.id}`}
              data-active={active ? "true" : "false"}
              className={cn(
                "group relative flex min-w-0 flex-col justify-between rounded-xl border p-3.5 transition-colors duration-150 sm:aspect-[1/0.86] sm:p-4",
                active
                  ? "border-foreground/45 bg-card ring-1 ring-foreground/15"
                  : "border-border/70 bg-card/30 hover:border-border hover:bg-card/65",
                cardDisabled && "opacity-50",
              )}
            >
              <button
                type="button"
                disabled={cardDisabled}
                aria-pressed={active}
                data-testid={`model-preset-select-${preset.id}`}
                title={
                  unavailable
                    ? `${effective.modelTag} provider is not available`
                    : `Use ${effective.modelTag} (${effective.defaultReasoning})`
                }
                onClick={() => {
                  onSelect({
                    providerId: preset.providerId,
                    model: effective.model,
                    reasoningLevel: active
                      ? reasoningLevel
                      : effective.defaultReasoning,
                  });
                }}
                className="flex flex-1 flex-col items-start text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors",
                      active
                        ? "border-foreground/25 bg-foreground/10 text-foreground"
                        : "border-border/60 bg-background/60 text-muted-foreground group-hover:text-foreground",
                    )}
                  >
                    {ProviderIcon ? (
                      <ProviderIcon className="size-4 shrink-0" />
                    ) : (
                      <span className="text-xs font-semibold">
                        {preset.name[0]}
                      </span>
                    )}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 text-[11px] font-medium tabular-nums",
                      active ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    <span className="truncate max-sm:hidden">
                      {effective.modelTag}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 shrink-0 rounded-full transition-colors",
                        active ? "bg-foreground" : "bg-border",
                      )}
                    />
                  </span>
                </div>

                <div className="mt-4 flex flex-col gap-0.5 sm:mt-5">
                  <span className="text-base font-semibold leading-tight tracking-tight text-foreground">
                    {preset.name}
                  </span>
                  <span
                    className={cn(
                      "text-xs font-medium leading-snug",
                      active ? "text-foreground/85" : "text-muted-foreground",
                    )}
                  >
                    {effective.role}
                  </span>
                  {!preset.modes && (
                    <span className="mt-0.5 line-clamp-2 min-h-[2.4em] text-[11px] leading-snug text-muted-foreground/85 max-sm:hidden">
                      {preset.description}
                    </span>
                  )}
                </div>
              </button>
              {renderModes(preset, effective)}

              <div
                role="group"
                aria-label={`${preset.name} reasoning level`}
                className="mt-3 grid grid-flow-col auto-cols-fr gap-0.5 rounded-lg border border-border/60 bg-background/70 p-0.5 max-sm:hidden"
              >
                {effective.efforts.map((effort) => {
                  const effortSelected =
                    active && displayedEffort === effort.value;
                  const isDefaultPreview =
                    !active && effective.defaultReasoning === effort.value;

                  return (
                    <button
                      key={effort.value}
                      type="button"
                      disabled={cardDisabled}
                      title={effort.title}
                      aria-pressed={effortSelected}
                      data-testid={`model-preset-effort-${preset.id}-${effort.value}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect({
                          providerId: preset.providerId,
                          model: effective.model,
                          reasoningLevel: effort.value,
                        });
                      }}
                      className={cn(
                        "min-w-0 truncate rounded-md px-1 py-1 text-center text-[11px] font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                        effortSelected
                          ? "bg-foreground text-background shadow-xs"
                          : isDefaultPreview
                            ? "text-foreground/75 hover:bg-muted/60 hover:text-foreground"
                            : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
                      {effort.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {(() => {
        const activePrimary = PRIMARY_MODEL_PRESETS.find((preset) =>
          isPresetActive(preset, selectedProviderId, selectedModel),
        );
        if (!activePrimary) return null;
        const effective =
          resolvePresetMode(activePrimary, selectedProviderId, selectedModel) ??
          activePrimary;
        return (
          <div
            role="group"
            aria-label={`${activePrimary.name} reasoning level`}
            className={cn(
              "mt-2 hidden rounded-xl border border-border/60 bg-card/40 px-3 py-1.5 max-sm:flex",
              activePrimary.modes && "flex-col gap-1.5",
            )}
          >
            {activePrimary.modes && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-medium text-muted-foreground">
                  {activePrimary.name} mode
                </span>
                {renderModes(activePrimary, effective, true)}
              </div>
            )}
            <div className="flex w-full items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted-foreground">
                {activePrimary.name} effort
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-border/60 bg-background/70 p-0.5">
                {effective.efforts.map((effort) => {
                  const effortSelected = reasoningLevel === effort.value;
                  return (
                    <button
                      key={effort.value}
                      type="button"
                      disabled={
                        disabled ||
                        (activePrimary.modes !== undefined &&
                          hasKnownProviders &&
                          !providersById.has(activePrimary.providerId))
                      }
                      data-testid={`model-preset-mobile-effort-${activePrimary.id}-${effort.value}`}
                      title={effort.title}
                      aria-pressed={effortSelected}
                      onClick={() => {
                        onSelect({
                          providerId: activePrimary.providerId,
                          model: effective.model,
                          reasoningLevel: effort.value,
                        });
                      }}
                      className={cn(
                        "rounded-md px-2 py-1 text-[11px] font-medium leading-none transition-colors",
                        effortSelected
                          ? "bg-foreground text-background shadow-xs"
                          : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
                      {effort.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      <div
        data-testid="model-preset-card-retard"
        data-active={retardActive ? "true" : "false"}
        className={cn(
          "mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 transition-colors duration-150",
          retardActive
            ? "border-foreground/45 bg-card ring-1 ring-foreground/15"
            : "border-border/55 bg-card/20 hover:border-border hover:bg-card/50",
          (disabled || retardUnavailable) && "opacity-50",
        )}
      >
        <button
          type="button"
          disabled={disabled || retardUnavailable}
          aria-pressed={retardActive}
          data-testid="model-preset-select-retard"
          title="Route to Sonnet 5.5 for quick, simple tasks"
          onClick={() => {
            onSelect({
              providerId: RETARD_MODEL_PRESET.providerId,
              model: RETARD_MODEL_PRESET.model,
              reasoningLevel: retardActive
                ? reasoningLevel
                : RETARD_MODEL_PRESET.defaultReasoning,
            });
          }}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
        >
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-md border",
              retardActive
                ? "border-foreground/25 bg-foreground/10 text-foreground"
                : "border-border/60 bg-background/60 text-muted-foreground",
            )}
          >
            {RetardIcon ? (
              <RetardIcon className="size-3.5 shrink-0" />
            ) : (
              <span className="text-[10px] font-semibold">R</span>
            )}
          </span>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-xs font-semibold text-foreground">
              {RETARD_MODEL_PRESET.name}
            </span>
            <span className="text-[11px] font-medium text-muted-foreground">
              {RETARD_MODEL_PRESET.modelTag}
            </span>
            <span className="text-[11px] text-muted-foreground/75 max-sm:hidden">
              · {RETARD_MODEL_PRESET.description}
            </span>
          </span>
        </button>

        <div
          role="group"
          aria-label="Retard mode reasoning level"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-background/70 p-0.5"
        >
          {RETARD_MODEL_PRESET.efforts.map((effort) => {
            const effortSelected =
              retardActive && reasoningLevel === effort.value;
            const isDefaultPreview =
              !retardActive &&
              RETARD_MODEL_PRESET.defaultReasoning === effort.value;

            return (
              <button
                key={effort.value}
                type="button"
                disabled={disabled || retardUnavailable}
                title={effort.title}
                aria-pressed={effortSelected}
                data-testid={`model-preset-effort-retard-${effort.value}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect({
                    providerId: RETARD_MODEL_PRESET.providerId,
                    model: RETARD_MODEL_PRESET.model,
                    reasoningLevel: effort.value,
                  });
                }}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  effortSelected
                    ? "bg-foreground text-background shadow-xs"
                    : isDefaultPreview
                      ? "text-foreground/75 hover:bg-muted/60 hover:text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
              >
                {effort.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
