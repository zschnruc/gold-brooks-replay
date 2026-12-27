import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LayersMenu from "../src/components/LayersMenu";
import { DEFAULT_CHART_LAYERS } from "../src/lib/chartLayers";

describe("LayersMenu", () => {
  it("renders expected groups, toggles EMA20, and restores trigger focus on Escape", () => {
    const onChange = vi.fn();
    render(<LayersMenu value={{ ...DEFAULT_CHART_LAYERS }} onChange={onChange} />);

    const trigger = screen.getByRole("button", { name: /显示/ });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    trigger.focus();
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const dialog = screen.getByRole("dialog", { name: "图表标记显示设置" });
    const titles = Array.from(dialog.querySelectorAll(".layers-group-title")).map((el) => el.textContent);
    for (const expected of ["指标", "时段", "手动画线", "模拟交易"]) {
      expect(titles).toContain(expected);
    }
    expect(titles).not.toContain("分析标注");

    const emaCheckbox = screen.getByRole("checkbox", { name: "EMA20" });
    expect(emaCheckbox).toHaveAttribute("aria-checked", "true");
    fireEvent.click(emaCheckbox);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_CHART_LAYERS, ema: false });

    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape", bubbles: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on outside pointerdown without calling onChange", () => {
    const onChange = vi.fn();
    render(<LayersMenu value={{ ...DEFAULT_CHART_LAYERS }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /显示/ }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
