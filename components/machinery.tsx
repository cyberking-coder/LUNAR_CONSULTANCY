"use client";
import { motion } from "framer-motion";

const STEEL = "#2a2e37", STEEL_2 = "#3a3f4a", EDGE = "#6d7480", ORANGE = "#ff5a1f", DARK = "#0c0d10";
/** Turn around the group's own 0,0, which is where each joint or axle sits. */
const PIVOT = { originX: "0px", originY: "0px", transformBox: "view-box" } as const;

function Wheel({ x, y, r = 10, spin }: { x: number; y: number; r?: number; spin: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <motion.g style={PIVOT} animate={spin ? { rotate: 360 } : undefined} transition={{ duration: 1.1, ease: "linear", repeat: Infinity }}>
        <circle r={r} fill={DARK} stroke={EDGE} strokeWidth="2" />
        <circle r={r * 0.42} fill={STEEL_2} />
        <path d={`M0 ${-r * 0.8}V${r * 0.8}M${-r * 0.8} 0H${r * 0.8}`} stroke={EDGE} strokeWidth="1" />
      </motion.g>
    </g>
  );
}

/** Hywa tipper from the side, driving right. 150 x 62, wheels touch y = 62. */
export function Hywa({ load = "#b98a55" }: { load?: string }) {
  return (
    <g>
      <path d="M10 15Q28 3 48 9T92 12L96 17H8Z" fill={load} />
      <path d="M2 14H100L95 44H10Z" fill={ORANGE} />
      <path d="M22 16L26 43M42 16L44 43M62 16V43M81 16L79 43" stroke="#a83409" strokeWidth="2.5" />
      <rect x="6" y="44" width="136" height="6" fill={STEEL_2} />
      <path d="M106 12H130Q135 12 137 18L143 32V48H106Z" fill={STEEL_2} stroke={EDGE} />
      <path d="M114 17H129Q131 17 132 20L136 31H114Z" fill="#9fc4d8" />
      <rect x="139" y="38" width="5" height="4" fill="#ffe9a8" />
      <Wheel x={24} y={52} spin /><Wheel x={48} y={52} spin /><Wheel x={122} y={52} spin />
    </g>
  );
}

const DIG = { duration: 4.5, repeat: Infinity, ease: "easeInOut" } as const;
/**
 * Poclain excavator facing left. About 200 x 130, tracks touch y = 130.
 * The arm digs while `working`, and holds still otherwise.
 */
export function Poclain({ working }: { working: boolean }) {
  const swing = (frames: number[], rest: number) => ({ animate: { rotate: working ? frames : rest }, transition: working ? DIG : { duration: 0.8 } });
  return (
    <g>
      <rect x="96" y="108" width="98" height="22" rx="11" fill={DARK} stroke={EDGE} strokeWidth="2" />
      {[109, 127, 145, 163, 181].map((x) => <circle key={x} cx={x} cy="119" r="5.5" fill={STEEL_2} />)}
      <rect x="128" y="100" width="34" height="9" fill={STEEL_2} />
      <path d="M112 78H190Q196 78 196 84V100H112Z" fill={ORANGE} />
      <rect x="172" y="70" width="5" height="9" fill={STEEL_2} />
      <path d="M116 46H140Q146 46 147 52L150 78H112V50Q112 46 116 46Z" fill={STEEL} stroke={EDGE} />
      <path d="M118 52H138L141 72H118Z" fill="#9fc4d8" />
      {/* boom, stick and bucket: each turns around the joint it hangs from */}
      <g transform="translate(118 86)">
        <motion.g style={PIVOT} {...swing([0, -7, -3, 9, 0], 4)}>
          <path d="M-4 5L-34 -56L-62 -62L-62 -54L-40 -47L-14 8Z" fill={ORANGE} stroke="#a83409" />
          <g transform="translate(-60 -58)">
            <motion.g style={PIVOT} {...swing([0, 20, -22, -8, 0], 2)}>
              <path d="M6 -7L-5 -4L-24 50L-17 53Z" fill={STEEL_2} stroke={EDGE} />
              <g transform="translate(-21 50)">
                <motion.g style={PIVOT} {...swing([0, 28, -45, -30, 0], 0)}>
                  <path d="M-5 -4H13L16 14Q8 26 -6 20L-9 12Z" fill={ORANGE} stroke="#a83409" />
                  <path d="M-9 12L-14 18L-6 20" fill={EDGE} />
                </motion.g>
              </g>
            </motion.g>
          </g>
        </motion.g>
      </g>
      <circle cx="118" cy="86" r="4" fill={STEEL_2} stroke={EDGE} />
    </g>
  );
}

/** Ring that pulses around a working machine, or sits still in amber when it is idle. */
export function StatusRing({ x, y, r, color, pulse }: { x: number; y: number; r: number; color: string; pulse: boolean }) {
  return (
    <g fill="none" stroke={color}>
      <circle cx={x} cy={y} r={r} strokeWidth="1.5" strokeDasharray="3 5" opacity="0.8" />
      {pulse && <motion.circle cx={x} cy={y} initial={{ r: r * 0.85, opacity: 0.7 }} animate={{ r: r * 1.18, opacity: 0 }} transition={{ duration: 2, repeat: Infinity, ease: "easeOut" }} strokeWidth="2" />}
    </g>
  );
}
