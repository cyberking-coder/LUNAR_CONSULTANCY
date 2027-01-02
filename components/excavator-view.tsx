"use client";
import { MotionConfig } from "framer-motion";
import type { MachineState } from "@/lib/types";
import { Poclain, StatusRing } from "./machinery";

const LOOK: Record<MachineState, { text: string; color: string }> = {
  Working: { text: "WORKING", color: "#5fd68a" }, Idle: { text: "IDLE", color: "#f5c451" }, Off: { text: "SHIFT ENDED", color: "#6d7480" },
};

/** Moves while the machine is marked Working and holds still otherwise. */
export function ExcavatorView({ state, idleFor }: { state: MachineState; idleFor: string }) {
  const look = LOOK[state];
  return (
    <MotionConfig reducedMotion="user">
      <svg viewBox="0 0 300 150" role="img" aria-label={`Excavator ${look.text.toLowerCase()}`} className="mb-4 block w-full rounded-sm border border-line bg-[#0c0d10]">
        <path d="M0 138H110Q92 146 70 147T20 143H0Z" fill="#1b1712" /><path d="M110 138H300" stroke="#3a3f4a" strokeWidth="2" />
        <g transform="translate(60 8)"><Poclain working={state === "Working"} /></g>
        <StatusRing x={205} y={76} r={42} color={look.color} pulse={state === "Working"} />
        <g style={{ fontFamily: "var(--font-mono)" }}>
          <text x="10" y="18" fontSize="10" fontWeight="600" fill={look.color}>[ {look.text} ]</text>
          {idleFor && <text x="10" y="32" fontSize="9" fill="#9aa1ab">{idleFor}</text>}
        </g>
      </svg>
    </MotionConfig>
  );
}
