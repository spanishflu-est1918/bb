// @vitest-environment jsdom

import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewThreadModelPresets } from "./NewThreadModelPresets";

afterEach(() => {
  cleanup();
});

const MOCK_PROVIDERS = [
  { value: "acp-antigravity", label: "Antigravity" },
  { value: "claude-code", label: "Claude Code" },
  { value: "codex", label: "Codex" },
];

describe("NewThreadModelPresets", () => {
  it("routes Neon, Opus, and Retard to their default models and reasoning levels", () => {
    const onSelect = vi.fn();
    render(
      <NewThreadModelPresets
        selectedProviderId="codex"
        selectedModel="gpt-6.2-astra"
        reasoningLevel="medium"
        providerOptions={MOCK_PROVIDERS}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByTestId("model-preset-select-neon"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "acp-antigravity",
      model: "gemini-4-neon",
      reasoningLevel: "medium",
    });

    fireEvent.click(screen.getByTestId("model-preset-select-opus"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "claude-code",
      model: "claude-opus-5-5",
      reasoningLevel: "medium",
    });

    fireEvent.click(screen.getByTestId("model-preset-select-retard"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "claude-code",
      model: "claude-sonnet-5-5",
      reasoningLevel: "medium",
    });
  });

  it("defaults Astra to GPT-6.2-Astra Medium when switching from another model", () => {
    const onSelect = vi.fn();
    render(
      <NewThreadModelPresets
        selectedProviderId="acp-antigravity"
        selectedModel="gemini-4-neon"
        reasoningLevel="medium"
        providerOptions={MOCK_PROVIDERS}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByTestId("model-preset-card-neon").dataset.active).toBe(
      "true",
    );
    expect(screen.getByTestId("model-preset-card-astra").dataset.active).toBe(
      "false",
    );

    fireEvent.click(screen.getByTestId("model-preset-select-astra"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "codex",
      model: "gpt-6.2-astra",
      reasoningLevel: "medium",
    });
  });

  it.each([
    {
      model: "gpt-6.2-astra",
      mode: "all-rounder",
      role: "All-rounder",
      effort: "xhigh",
      efforts: ["low", "medium", "high", "xhigh"],
      other: "long-horizon",
      nextModel: "gpt-6.3-astra",
      nextEffort: "persistent",
    },
    {
      model: "gpt-6.3-astra",
      mode: "long-horizon",
      role: "Long-horizon",
      effort: "ultra",
      efforts: ["high", "max", "ultra", "persistent"],
      other: "all-rounder",
      nextModel: "gpt-6.2-astra",
      nextEffort: "medium",
    },
  ] as const)(
    "preserves $model effort and switches modes on desktop and mobile",
    ({ model, mode, role, effort, efforts, other, nextModel, nextEffort }) => {
      const onSelect = vi.fn();
      const { container } = render(
        <NewThreadModelPresets
          selectedProviderId="codex"
          selectedModel={model}
          reasoningLevel={effort}
          providerOptions={MOCK_PROVIDERS}
          onSelect={onSelect}
        />,
      );
      expect(container.querySelectorAll("button button")).toHaveLength(0);
      expect(screen.getByTestId("model-preset-card-astra").dataset.active).toBe(
        "true",
      );
      const card = screen.getByTestId("model-preset-select-astra");
      expect(card.textContent).toContain(role);
      fireEvent.click(card);
      const selection = { providerId: "codex", model, reasoningLevel: effort };
      expect(onSelect).toHaveBeenLastCalledWith(selection);
      for (const prefix of ["model-preset-", "model-preset-mobile-"]) {
        const current = screen.getByTestId(`${prefix}mode-astra-${mode}`);
        expect(current.getAttribute("aria-pressed")).toBe("true");
        fireEvent.click(current);
        expect(onSelect).toHaveBeenLastCalledWith(selection);
        const effortPrefix = `${prefix}effort-astra-`;
        expect(
          Array.from(
            container.querySelectorAll(`[data-testid^="${effortPrefix}"]`),
            (button) => button.getAttribute("data-testid"),
          ),
        ).toEqual(efforts.map((value) => effortPrefix + value));
        expect(
          screen
            .getByTestId(effortPrefix + effort)
            .getAttribute("aria-pressed"),
        ).toBe("true");
        fireEvent.click(screen.getByTestId(effortPrefix + "high"));
        expect(onSelect).toHaveBeenLastCalledWith({
          ...selection,
          reasoningLevel: "high",
        });
        fireEvent.click(screen.getByTestId(`${prefix}mode-astra-${other}`));
        expect(onSelect).toHaveBeenLastCalledWith({
          providerId: "codex",
          model: nextModel,
          reasoningLevel: nextEffort,
        });
      }
      expect(onSelect).toHaveBeenCalledTimes(7);
    },
  );

  it("supports one-click subtoggle effort overrides on every preset", () => {
    const onSelect = vi.fn();
    render(
      <NewThreadModelPresets
        selectedProviderId="acp-antigravity"
        selectedModel="gemini-4-neon"
        reasoningLevel="medium"
        providerOptions={MOCK_PROVIDERS}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByTestId("model-preset-effort-neon-high"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "acp-antigravity",
      model: "gemini-4-neon",
      reasoningLevel: "high",
    });

    fireEvent.click(screen.getByTestId("model-preset-effort-opus-max"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "claude-code",
      model: "claude-opus-5-5",
      reasoningLevel: "max",
    });

    fireEvent.click(screen.getByTestId("model-preset-effort-astra-xhigh"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "codex",
      model: "gpt-6.2-astra",
      reasoningLevel: "xhigh",
    });

    fireEvent.click(screen.getByTestId("model-preset-effort-retard-low"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "claude-code",
      model: "claude-sonnet-5-5",
      reasoningLevel: "low",
    });
  });
});
