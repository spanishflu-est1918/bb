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
  it("routes Neon, Opus, Astra, and Retard to their default models and reasoning levels", () => {
    const onSelect = vi.fn();
    render(
      <NewThreadModelPresets
        selectedProviderId="codex"
        selectedModel="gpt-6.3-astra"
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

  it("defaults Astra to GPT-6.3-Astra Persistent when switching from another model", () => {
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
      model: "gpt-6.3-astra",
      reasoningLevel: "persistent",
    });
  });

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

    fireEvent.click(screen.getByTestId("model-preset-effort-astra-persistent"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "codex",
      model: "gpt-6.3-astra",
      reasoningLevel: "persistent",
    });

    fireEvent.click(screen.getByTestId("model-preset-effort-retard-low"));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerId: "claude-code",
      model: "claude-sonnet-5-5",
      reasoningLevel: "low",
    });
  });
});
