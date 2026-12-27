import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bar } from "../src/types";
import type { Drawing } from "../src/lib/chartDrawings";
import type { MarketDataResult } from "../src/standalone/marketData";
import { loadDrawings, saveDrawings } from "../src/lib/chartDrawings";
import { loadTradeCommands, saveTradeCommands, type TradeCommand } from "../src/lib/replayTrading";

const fetchMock = vi.fn();

vi.mock("../src/standalone/marketData", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/standalone/marketData")>();
  return {
    ...actual,
    fetchInstrumentBars: (...args: unknown[]) => fetchMock(...args),
  };
});

vi.mock("../src/components/ChartPanel", () => ({
  default: function MockChartPanel(props: {
    bars: Bar[];
    drawings: Drawing[];
    replayActive: boolean;
    priceDecimals?: number;
    trading?: { position: { avg_price: number; qty: number } | null } | null;
    onBarClick: (bar: Bar) => void;
  }) {
    return (
      <div
        data-testid="mock-chart"
        data-bars={props.bars.length}
        data-drawing-ids={props.drawings.map((d) => d.id).join(",")}
        data-replay-active={String(props.replayActive)}
        data-price-decimals={props.priceDecimals}
        data-pos-avg={props.trading?.position ? String(props.trading.position.avg_price) : ""}
      >
        <button type="button" data-testid="pick-bar-2" onClick={() => props.onBarClick(props.bars[2])}>
          pick
        </button>
      </div>
    );
  },
}));

import StandaloneApp from "../src/standalone/StandaloneApp";

function makeBars(count: number): Bar[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: `2024-01-02 09:${String(i * 5).padStart(2, "0")}`,
    session_date: "2024-01-02",
    open: 100 + i * 5,
    high: 104 + i * 5,
    low: 99 + i * 5,
    close: 100 + i * 5,
    volume: 100,
    is_complete: true,
    ema20: 100 + i * 5,
    bar_type: null,
    bar_type_zh: null,
    market_cycle: null,
  })).map((b, i) => (i >= 12 ? { ...b, ts: `2024-01-02 ${String(10 + Math.floor((i * 5) / 60)).padStart(2, "0")}:${String((i * 5) % 60).padStart(2, "0")}` } : b));
}

function hline(id: string, price: number): Drawing {
  return { id, kind: "hline", points: [{ ts: "2024-01-02 09:00", price }], color: "#123456", lineWidth: 1 };
}

describe("StandaloneApp persistence and replay integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("hydrates daily-only instruments from their :TF1440 storage keys, not the bare 5m symbol key", async () => {
    window.localStorage.setItem("gold-pa-instrument-v1", "HK00700");
    saveDrawings("HK00700:TF1440", [hline("daily-drawing", 300)]);
    saveDrawings("HK00700", [hline("bare-drawing", 100)]);
    const dailyCmd: TradeCommand = {
      id: "daily-trade",
      created_at: "2024-01-01T00:00:00Z",
      type: "place",
      bar_ts: "",
      side: "buy",
      kind: "market",
      qty: 100,
    };
    const dailyBars = Array.from({ length: 20 }, (_, i) => ({
      ...makeBars(20)[i],
      ts: `2023-12-${String(1 + i).padStart(2, "0")} 00:00`,
      close: 300 + i,
    }));
    dailyCmd.bar_ts = dailyBars[5].ts;
    saveTradeCommands([dailyCmd], "HK00700:TF1440");
    saveTradeCommands([], "HK00700");

    fetchMock.mockResolvedValue({ bars: dailyBars, meta: { endpoint: "mock", skipped: 0, duplicates: 0, fetchedMs: Date.now() } } as unknown as MarketDataResult);

    render(<StandaloneApp />);
    const chart = await screen.findByTestId("mock-chart");
    await waitFor(() => expect(chart.getAttribute("data-drawing-ids")).toBe("daily-drawing"));
    // Hydrated commands from :TF1440 evaluated to open a position of 100 shares.
    expect(chart.getAttribute("data-pos-avg")).not.toBe("");
    expect(loadTradeCommands("HK00700:TF1440")).toHaveLength(1);
    expect(loadDrawings("HK00700:TF1440").map((d) => d.id)).toEqual(["daily-drawing"]);
  });

  it("non-replay BUY fills at the displayed latest bar close (or clicked bar), never bar 0", async () => {
    const onlineBars = makeBars(20); // close[0] = 100, close[19] = 195
    let nowMs = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    fetchMock.mockResolvedValue({ bars: onlineBars, meta: { endpoint: "mock", skipped: 0, duplicates: 0, fetchedMs: Date.now() } } as unknown as MarketDataResult);

    render(<StandaloneApp />);
    await screen.findByTestId("mock-chart");
    await waitFor(() => expect(screen.getByTestId("mock-chart").getAttribute("data-bars")).toBe("20"));

    const buy = screen.getByText("BUY").closest("button")!;
    fireEvent.click(buy);
    await waitFor(() => expect(screen.getByTestId("mock-chart").getAttribute("data-pos-avg")).toBe("195"));
    expect(screen.getByTestId("mock-chart").getAttribute("data-replay-active")).toBe("true");

    // Exit replay, pick bar index 2 (close = 110), then BUY must fill at bar 2's close
    // and prune the abandoned future command recorded at bar 19.
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.getByTestId("mock-chart").getAttribute("data-replay-active")).toBe("false"));
    nowMs += 1000;
    fireEvent.click(screen.getByTestId("pick-bar-2"));
    fireEvent.click(buy);
    await waitFor(() => expect(screen.getByTestId("mock-chart").getAttribute("data-pos-avg")).toBe("110"));
  });

  it("Escape while a drawing tool is active does not exit replay, and latest-bar default fill matches clicked bar after reset", async () => {
    const onlineBars = makeBars(20);
    fetchMock.mockResolvedValue({ bars: onlineBars, meta: { endpoint: "mock", skipped: 0, duplicates: 0, fetchedMs: Date.now() } } as unknown as MarketDataResult);

    render(<StandaloneApp />);
    await screen.findByTestId("mock-chart");
    await waitFor(() => expect(screen.getByTestId("mock-chart").getAttribute("data-bars")).toBe("20"));

    fireEvent.click(screen.getByTestId("pick-bar-2"));
    fireEvent.click(screen.getByText("BUY").closest("button")!);
    await waitFor(() => expect(screen.getByTestId("mock-chart").getAttribute("data-pos-avg")).toBe("110"));

    fireEvent.click(screen.getByRole("button", { name: "趋势线" }));
    fireEvent.keyDown(window, { key: "Escape" });
    // ChartPanel is mocked here; StandaloneApp must still refuse to exit replay while activeTool !== cursor.
    expect(screen.getByTestId("mock-chart").getAttribute("data-replay-active")).toBe("true");
  });
});
