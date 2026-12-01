// Thin wrapper over Chart.js (only the parts the Stats view uses are registered,
// so the rest is tree-shaken). Colors come from the CSS tokens, so charts follow
// the iOS light/dark setting.

import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js';
import { useEffect, useRef, useState, type DependencyList } from 'react';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, LineController, LineElement, PointElement, Tooltip);

export interface ChartTheme {
  text: string;
  textSecondary: string;
  grid: string;
  surface: string;
  accent: string;
  series: { weights: string; abs: string; stretches: string; runs: string };
}

function readTheme(): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const v = (name: string) => style.getPropertyValue(name).trim();
  return {
    text: v('--text'),
    textSecondary: v('--text-secondary'),
    grid: v('--fill'),
    surface: v('--surface'),
    accent: v('--accent'),
    series: { weights: v('--series-weights'), abs: v('--series-abs'), stretches: v('--series-stretches'), runs: v('--series-runs') },
  };
}

const darkQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : undefined;

/** The current chart colors; re-read when the system switches light/dark. */
function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const onChange = () => setTheme(readTheme());
    darkQuery?.addEventListener('change', onChange);
    return () => darkQuery?.removeEventListener('change', onChange);
  }, []);
  return theme;
}

/** Defaults shared by every chart: recessive axes, tap tooltips, no animation on rebuild. */
function withDefaults(config: ChartConfiguration, theme: ChartTheme): ChartConfiguration {
  return {
    ...config,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      color: theme.textSecondary,
      font: { family: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif', size: 12 },
      ...config.options,
      plugins: {
        legend: { display: false },
        ...config.options?.plugins,
        tooltip: {
          backgroundColor: theme.text,
          titleColor: theme.surface,
          bodyColor: theme.surface,
          footerColor: theme.surface,
          padding: 10,
          cornerRadius: 8,
          displayColors: false,
          ...config.options?.plugins?.tooltip,
        },
      },
    },
  } as ChartConfiguration;
}

/** A Chart.js canvas. `build` runs again when `deps` or the color scheme change. */
export function ChartView(props: {
  build: (theme: ChartTheme) => ChartConfiguration;
  deps: DependencyList;
  height?: number;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useChartTheme();

  useEffect(() => {
    if (!canvas.current) return;
    const chart = new Chart(canvas.current, withDefaults(props.build(theme), theme));
    return () => chart.destroy();
  }, [theme, ...props.deps]); // build is a new closure every render; deps say when it changed

  return (
    <div className="chart" style={{ height: props.height ?? 200 }}>
      <canvas ref={canvas} role="img" aria-label={props.label} />
    </div>
  );
}

/** Common axis styling. */
export function axis(theme: ChartTheme, extra: { ticks?: Record<string, unknown>; [key: string]: unknown } = {}) {
  const { ticks, ...rest } = extra;
  return {
    grid: { color: theme.grid, drawTicks: false },
    border: { display: false },
    ...rest,
    ticks: { color: theme.textSecondary, padding: 6, maxTicksLimit: 5, ...ticks },
  };
}
