import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function Svg(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false" {...props} />
  );
}

export function DumbbellIcon(props: IconProps) {
  return (
    <Svg fill="currentColor" {...props}>
      <rect x="2" y="8.5" width="3" height="7" rx="1" />
      <rect x="5" y="6" width="3" height="12" rx="1" />
      <rect x="8" y="11" width="8" height="2" rx="0.6" />
      <rect x="16" y="6" width="3" height="12" rx="1" />
      <rect x="19" y="8.5" width="3" height="7" rx="1" />
    </Svg>
  );
}

/** A six-pack: two columns of three. */
export function AbsIcon(props: IconProps) {
  return (
    <Svg fill="currentColor" {...props}>
      {[3.5, 9.5, 15.5].map((y) =>
        [6, 12.75].map((x) => (
          <rect key={`${x},${y}`} x={x} y={y} width="5.25" height="5" rx="1.6" />
        )),
      )}
    </Svg>
  );
}

/** A figure in a side lunge, arm reaching over: a stretch. */
export function StretchIcon(props: IconProps) {
  return (
    <Svg fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="13" cy="4.5" r="2.2" fill="currentColor" stroke="none" />
      <path d="M12.5 8 11 14" />
      <path d="M11 14 5 20.5" />
      <path d="M11 14l6.5 2.5 1.5 4" />
      <path d="M12.2 9.5 19.5 5" />
      <path d="M12 10 7 12" />
    </Svg>
  );
}

/** A running figure, mid-stride. */
export function RunIcon(props: IconProps) {
  return (
    <Svg fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="15" cy="4.5" r="2.2" fill="currentColor" stroke="none" />
      <path d="M13.5 8.5 11 14" />
      <path d="M11 14l3.5 2.5-1 4.5" />
      <path d="M11 14l-2.5 3.5H4.5" />
      <path d="M13.5 8.5 9 9.5 7 12" />
      <path d="M13.5 8.5l2.5 3.5 3.5.5" />
    </Svg>
  );
}

export function ProgressIcon(props: IconProps) {
  return (
    <Svg fill="currentColor" {...props}>
      <rect x="3.5" y="13" width="4" height="7.5" rx="1" />
      <rect x="10" y="9" width="4" height="11.5" rx="1" />
      <rect x="16.5" y="4" width="4" height="16.5" rx="1" />
    </Svg>
  );
}

const GEAR_RADIUS = 8.5;
const GEAR_TOOTH_PERIOD = (2 * Math.PI * GEAR_RADIUS) / 8; // 8 teeth

/** A gear: the teeth are a dashed ring around a solid ring. */
export function GearIcon(props: IconProps) {
  return (
    <Svg fill="none" stroke="currentColor" {...props}>
      <circle
        cx="12"
        cy="12"
        r={GEAR_RADIUS}
        strokeWidth="3"
        strokeDasharray={`${GEAR_TOOTH_PERIOD * 0.45} ${GEAR_TOOTH_PERIOD * 0.55}`}
      />
      <circle cx="12" cy="12" r="5.5" strokeWidth="3" />
    </Svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <Svg
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M15 5l-7 7 7 7" />
    </Svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <Svg
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M6 9l6 6 6-6" />
    </Svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Svg
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Svg>
  );
}
