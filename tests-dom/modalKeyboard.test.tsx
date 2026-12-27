import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import OfflineImport from "../src/components/OfflineImport";

describe("OfflineImport modal keyboard isolation and focus", () => {
  let windowSpy: ReturnType<typeof vi.fn> | null = null;

  afterEach(() => {
    if (windowSpy) window.removeEventListener("keydown", windowSpy);
    windowSpy = null;
  });

  it("opens dialog, isolates Escape from window keydown, and restores focus to trigger", () => {
    const onImport = vi.fn();
    const onOpenChange = vi.fn();
    render(<OfflineImport onImport={onImport} onOpenChange={onOpenChange} />);

    const trigger = screen.getByRole("button", { name: /导入数据/ });
    trigger.focus();
    fireEvent.click(trigger);

    expect(onOpenChange).toHaveBeenCalledWith(true);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    windowSpy = vi.fn();
    window.addEventListener("keydown", windowSpy);

    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape", bubbles: true });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(windowSpy).not.toHaveBeenCalled();
    expect(onImport).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it("does not leak Space or Arrow keys from modal controls to window handlers", () => {
    render(<OfflineImport onImport={vi.fn()} onOpenChange={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: /导入数据/ });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog");

    windowSpy = vi.fn();
    window.addEventListener("keydown", windowSpy);

    const downloadButton = screen.getByRole("button", { name: /下载示例/ });
    downloadButton.focus();
    fireEvent.keyDown(downloadButton, { key: " ", code: "Space", bubbles: true });
    fireEvent.keyDown(downloadButton, { key: "ArrowRight", code: "ArrowRight", bubbles: true });

    expect(windowSpy).not.toHaveBeenCalled();
    expect(dialog).toBeInTheDocument();

    const closeButton = screen.getByRole("button", { name: "关闭导入窗口" });
    fireEvent.click(closeButton);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
