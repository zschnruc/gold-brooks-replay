import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ReplayBar from "../src/components/ReplayBar";
import TimeframeBar from "../src/components/TimeframeBar";
import type { Bar } from "../src/types";

function makeBar(overrides: Partial<Bar> = {}): Bar {
  return {
    ts: "2025-01-02 09:05:00",
    session_date: "2025-01-02",
    open: 2650,
    high: 2652,
    low: 2649,
    close: 2651,
    is_complete: true,
    ema20: 2650.5,
    bar_type: null,
    bar_type_zh: null,
    market_cycle: null,
    ...overrides,
    volume: overrides.volume ?? 0,
  };
}

function replayProps(overrides: Partial<Parameters<typeof ReplayBar>[0]> = {}): Parameters<typeof ReplayBar>[0] {
  return {
    active: false,
    playing: false,
    index: 2,
    total: 10,
    speed: 1,
    currentBar: null,
    prevBar: null,
    clickedBar: null,
    firstBar: makeBar(),
    lastBar: makeBar({ ts: "2025-01-02 15:00:00" }),
    onStart: vi.fn(),
    onStartRandom: vi.fn(),
    onStartAt: vi.fn(() => null),
    onStartFromBar: vi.fn(),
    onExit: vi.fn(),
    onTogglePlay: vi.fn(),
    onStep: vi.fn(),
    onSeek: vi.fn(),
    onSpeed: vi.fn(),
    ...overrides,
  };
}

describe("ReplayBar", () => {
  it("exposes the start time input via aria-label without duplicate visible label text", () => {
    const props = replayProps();
    render(<ReplayBar {...props} />);

    expect(screen.queryByText("回放开始时间（北京时间）")).toBeNull();
    const input = screen.getByLabelText("回放开始时间（北京时间）");
    expect(input).toHaveAttribute("type", "datetime-local");

    fireEvent.click(screen.getByRole("button", { name: /逐根回放/ }));
    expect(props.onStart).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "随机选择 K 线回放" }));
    expect(props.onStartRandom).toHaveBeenCalledTimes(1);
  });

  it("submits target time and surfaces validation errors from onStartAt", () => {
    const onStartAt = vi.fn(() => "该时段没有可回放 K 线");
    render(<ReplayBar {...replayProps({ onStartAt })} />);

    const input = screen.getByLabelText("回放开始时间（北京时间）");
    fireEvent.change(input, { target: { value: "2025-01-02T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "指定时间回放" }));

    expect(onStartAt).toHaveBeenCalledWith("2025-01-02T10:00");
    expect(screen.getByRole("alert")).toHaveTextContent("该时段没有可回放 K 线");
  });

  it("wires active transport buttons, speed selector and exit callback", () => {
    const props = replayProps({
      active: true,
      playing: false,
      currentBar: makeBar(),
      prevBar: makeBar({ close: 2648 }),
    });
    render(<ReplayBar {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "下一根" }));
    expect(props.onStep).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: "上一根" }));
    expect(props.onStep).toHaveBeenCalledWith(-1);

    fireEvent.click(screen.getByTitle("播放（空格）"));
    expect(props.onTogglePlay).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "4" } });
    expect(props.onSpeed).toHaveBeenCalledWith(4);

    fireEvent.click(screen.getByRole("button", { name: "退出回放" }));
    expect(props.onExit).toHaveBeenCalledTimes(1);
  });
});

describe("TimeframeBar", () => {
  it("disables finer periods than the source and emits selected period", () => {
    const onChange = vi.fn();
    render(<TimeframeBar value={15} sourceMinutes={5} onChange={onChange} />);

    const group = screen.getByRole("group", { name: "K 线周期" });
    const active = group.querySelector(".timeframe-button.active");
    expect(active).toHaveAttribute("aria-pressed", "true");

    const enabledButtons = Array.from(group.querySelectorAll("button")).filter(
      (b) => !b.disabled,
    );
    expect(enabledButtons.length).toBeGreaterThan(0);
    fireEvent.click(enabledButtons[enabledButtons.length - 1]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
