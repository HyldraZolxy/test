import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSource, parseEvent } from "./liveSource";

describe("parseEvent", () => {
    it("accepts valid events with or without status", () => {
        const minimal = parseEvent(JSON.stringify({ event: "pause" }));
        expect(minimal?.event).toBe("pause");
        expect(minimal?.status).toEqual({});
        expect(Number.isFinite(minimal?.time)).toBe(true);

        const full = parseEvent(JSON.stringify({ event: "scoreChanged", time: 1234, status: { energy: 0.8 } }));
        expect(full).toEqual({ event: "scoreChanged", time: 1234, status: { energy: 0.8 } });
    });

    it("rejects malformed JSON, arrays, missing event, or invalid status", () => {
        expect(parseEvent("{bad")).toBeNull();
        expect(parseEvent("[]")).toBeNull();
        expect(parseEvent("null")).toBeNull();
        expect(parseEvent(JSON.stringify({ time: 1 }))).toBeNull();
        expect(parseEvent(JSON.stringify({ event: "pause", status: [] }))).toBeNull();
        expect(parseEvent(JSON.stringify({ event: "pause", status: "nope" }))).toBeNull();
        expect(parseEvent(JSON.stringify({ event: "pause", status: null }))).toBeNull();
    });
});

describe("LiveSource", () => {
    const sockets: FakeWebSocket[] = [];

    class FakeWebSocket {
        onopen: (() => void) | null = null;
        onmessage: ((e: MessageEvent<string>) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close = vi.fn();

        constructor() {
            sockets.push(this);
        }
    }

    beforeEach(() => {
        sockets.length = 0;
        vi.stubGlobal("WebSocket", FakeWebSocket);
        vi.stubGlobal("window", globalThis);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("ignores repeated start calls and cleans up on stop", () => {
        const source = new LiveSource("127.0.0.1", 6557);
        source.start();
        source.start();
        expect(sockets).toHaveLength(1);

        source.stop();
        expect(sockets[0].close).toHaveBeenCalledTimes(1);
    });
});
