"use client";
import { motion, MotionConfig } from "framer-motion";
import { Hywa, Poclain, StatusRing } from "./machinery";

const LAP = 10; // seconds for one truck to cross
const BEAT = LAP / 2; // a truck reaches the gate every half lap
const GATE_X = 232;
// A truck travels from -160 to 660 and its number plate meets the beam at GATE_X.
const AT_GATE = (GATE_X + 20) / 820;
const hit = (AT_GATE * LAP) % BEAT / BEAT; // the same moment, as a fraction of one beat
const flash = [0, hit, hit + 0.04, Math.min(0.99, hit + 0.34), Math.min(1, hit + 0.4)];

/** Decorative picture of a working yard. The numbers in it are not live data. */
export function OperationsHero() {
  const beat = { duration: BEAT, repeat: Infinity, ease: "linear" as const };
  return (
    <MotionConfig reducedMotion="user">
      <section aria-hidden="true" className="bracket relative mb-3 overflow-hidden rounded-sm border border-line bg-card sm:mb-4">
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 font-mono text-[11px] text-muted sm:text-xs">
          <span className="relative flex min-w-0 items-center gap-2 whitespace-nowrap"><motion.span className="size-2 shrink-0 rounded-full bg-ok" animate={{ opacity: [0.35, 0.35, 1, 1, 0.35] }} transition={{ ...beat, times: flash }} /><span className="text-ink">MH 12 CT 0705 · 3 BRASS</span>
            <motion.span className="text-ok" animate={{ opacity: [0, 0, 1, 1, 0] }} transition={{ ...beat, times: flash }}>VERIFIED</motion.span></span>
          <span className="flex items-center gap-1.5 text-ok"><motion.span className="size-2 rounded-full bg-ok" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />WORKING</span>
        </div>
        <svg viewBox="0 0 640 168" className="block w-full">
          <path d="M0 96H640" stroke="#23262e" />
          <path d="M404 96Q430 84 470 88T560 78T640 84V122H404Z" fill="#1b1712" />
          <path d="M446 96Q466 78 488 96Z" fill="#3a2d1e" />
          <g transform="translate(446 -2) scale(0.76)"><Poclain working /></g>
          <StatusRing x={562} y={52} r={38} color="#5fd68a" pulse />
          <rect y="122" width="640" height="46" fill="#0c0d10" />
          <path d="M0 152H640" stroke="#3a3f4a" strokeWidth="2" strokeDasharray="22 16" />
          {/* gate: far post, beam, trucks, near post */}
          <path d={`M${GATE_X - 8} 30H${GATE_X + 8}V134H${GATE_X - 8}Z`} fill="#23262e" stroke="#6d7480" />
          <rect x={GATE_X - 30} y="24" width="60" height="16" fill="#111317" stroke="#ff5a1f" />
          <text x={GATE_X} y="35.5" textAnchor="middle" fontSize="10" fontWeight="600" fill="#eceef1" style={{ fontFamily: "var(--font-mono)" }}>ANPR</text>
          <motion.path d={`M${GATE_X} 42L${GATE_X - 34} 150H${GATE_X + 34}Z`} fill="#ff5a1f" animate={{ opacity: [0.07, 0.07, 0.34, 0.1, 0.07] }} transition={{ ...beat, times: flash }} />
          {[0, -BEAT].map((delay, i) => (
            <motion.g key={delay} initial={{ x: -160 }} animate={{ x: 660 }} transition={{ duration: LAP, delay, repeat: Infinity, ease: "linear" }}>
              <g transform="translate(0 84)"><Hywa load={i ? "#8d9197" : "#b98a55"} /></g>
            </motion.g>
          ))}
          <motion.path d={`M${GATE_X} 42V150`} stroke="#ff5a1f" strokeWidth="2" animate={{ opacity: [0.5, 0.5, 1, 0.6, 0.5] }} transition={{ ...beat, times: flash }} />
        </svg>
      </section>
    </MotionConfig>
  );
}
