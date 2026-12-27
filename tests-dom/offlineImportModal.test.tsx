import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import OfflineImport from "../src/components/OfflineImport";
import { parseOfflineInWorker } from "../src/standalone/offlineWorkerClient.ts";
import type { OfflineImportResult } from "../src/standalone/offlineData.ts";

vi.mock("../src/standalone/offlineWorkerClient.ts", () => ({
  parseOfflineInWorker: vi.fn(),
}));

const mockParse = vi.mocked(parseOfflineInWorker);

beforeEach(() => {
  mockParse.mockReset();
});

afterEach(() => {
  cleanup();
});

function openModal(onImport = vi.fn(), onOpenChange = vi.fn()) {
  const view = render(<OfflineImport onImport={onImport} onOpenChange={onOpenChange} />);
  const trigger = screen.getByRole("button", { name: /导入数据/ }) as HTMLButtonElement;
  fireEvent.click(trigger);
  return { view, trigger, onImport, onOpenChange };
}

describe("OfflineImport modal keyboard, focus and busy UX", () => {
  it("isolates Escape, Space and Arrow keys from window listeners and notifies onOpenChange", () => {
    const winSpy = vi.fn();
    window.addEventListener("keydown", winSpy);
    try {
      const { onOpenChange } = openModal();
      expect(onOpenChange).toHaveBeenCalledWith(true);
      const dialog = screen.getByRole("dialog");

      const downloadBtn = screen.getByRole("button", { name: /下载示例/ });
      fireEvent.keyDown(downloadBtn, { key: " ", code: "Space" });
      fireEvent.keyDown(downloadBtn, { key: "ArrowLeft", code: "ArrowLeft" });
      fireEvent.keyDown(downloadBtn, { key: "ArrowRight", code: "ArrowRight" });
      expect(winSpy).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeTruthy();

      fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });
      expect(winSpy).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onOpenChange).toHaveBeenLastCalledWith(false);
    } finally {
      window.removeEventListener("keydown", winSpy);
    }
  });

  it("Escape while busy cancels via AbortController, closes, restores focus and ignores late results", async () => {
    let resolveResult!: (value: OfflineImportResult) => void;
    mockParse.mockImplementation(() => new Promise<OfflineImportResult>((resolve) => { resolveResult = resolve; }));
    const { trigger, onImport, onOpenChange } = openModal();

    const file = new File(["time,open,high,low,close\n2024-01-02 09:00,100,101,99,100.5\n2024-01-02 09:05,100.5,102,100,101\n"], "test.csv", { type: "text/csv" });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "导入并进入回放" }));

    await waitFor(() => expect(mockParse).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "正在解析…" })).toBeTruthy();
    const passedSignal = mockParse.mock.calls[0][2]?.signal;
    expect(passedSignal).toBeInstanceOf(AbortSignal);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape", code: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(passedSignal?.aborted).toBe(true);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(trigger);

    await act(async () => {
      resolveResult({} as OfflineImportResult);
      await Promise.resolve();
    });
    expect(onImport).not.toHaveBeenCalled();
  });

  it("auto-guesses market until the user manually changes it", () => {
    openModal();
    const symbolInput = screen.getByPlaceholderText("例如 XAUUSD") as HTMLInputElement;
    const select = screen.getByRole("combobox") as HTMLSelectElement;

    fireEvent.change(symbolInput, { target: { value: "rb2505" } });
    expect(select.value).toBe("cn_futures");

    fireEvent.change(symbolInput, { target: { value: "sh600000" } });
    expect(select.value).toBe("a_share");

    fireEvent.change(select, { target: { value: "xauusd" } });
    fireEvent.change(symbolInput, { target: { value: "rb2510" } });
    expect(select.value).toBe("xauusd");

    cleanup();
    openModal();
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [new File(["a"], "au2506.csv", { type: "text/csv" })] } });
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("cn_futures");
  });
});
