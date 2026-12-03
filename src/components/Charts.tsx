/**
 * مخططات لوحة التحكم — SVG خفيف بلا أي مكتبة خارجية، بألوان كحلية وذهبية.
 */
import { uiLocale } from '../lib/api';

// تدرجات كحلية + ذهبي + برونزي + عنابي — بلا ألوان دخيلة على هوية المكتب
export const CHART_COLORS = ['#1b3a7a', '#c2a04a', '#4c6fbf', '#8a6d3b', '#a5484b', '#6b5aa6', '#8a95ad', '#3d5a99'];
const GRID = '#eef1f8';
const DONUT_SIZE = 176;

function shortMonth(month: string) {
  const date = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return month;
  return new Intl.DateTimeFormat(uiLocale(), { month: 'short', timeZone: 'UTC' }).format(date);
}

type Slice = { label: string; value: number };

export function DonutChart({ data }: { data: Slice[] }) {
  const total = data.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
  const radius = DONUT_SIZE / 2 - 14;
  const center = DONUT_SIZE / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="donut-wrap">
      <svg
        width={DONUT_SIZE}
        height={DONUT_SIZE}
        viewBox={`0 0 ${DONUT_SIZE} ${DONUT_SIZE}`}
        role="img"
        aria-label="توزيع القضايا"
      >
        <circle cx={center} cy={center} r={radius} fill="none" stroke={GRID} strokeWidth={18} />
        {total > 0 &&
          data.map((item, index) => {
            const value = Number(item.value) || 0;
            const length = (value / total) * circumference;
            const dash = Math.max(0, length - 3);
            const track = (
              <circle
                key={item.label}
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={CHART_COLORS[index % CHART_COLORS.length]}
                strokeWidth={18}
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={-offset}
                strokeLinecap="round"
                transform={`rotate(-90 ${center} ${center})`}
              />
            );
            offset += length;
            return track;
          })}
        <text x={center} y={center - 4} textAnchor="middle" className="donut-total">
          {total}
        </text>
        <text x={center} y={center + 16} textAnchor="middle" className="donut-caption">
          قضية
        </text>
      </svg>
      <ul className="chart-legend">
        {data.map((item, index) => (
          <li key={item.label}>
            <span className="dot" style={{ background: CHART_COLORS[index % CHART_COLORS.length] }} />
            <span className="legend-label">{item.label}</span>
            <strong>{item.value}</strong>
          </li>
        ))}
        {data.length === 0 && <li className="muted small">لا بيانات بعد.</li>}
      </ul>
    </div>
  );
}

type Series = { key: string; label: string; color: string };

export function BarChart({
  data,
  series,
  height = 190,
  valueFormat,
}: {
  data: Record<string, any>[];
  series: Series[];
  height?: number;
  valueFormat?: (value: number) => string;
}) {
  const width = 520;
  const padding = { top: 14, right: 8, bottom: 26, left: 8 };
  const plotHeight = height - padding.top - padding.bottom;
  const max = Math.max(1, ...data.flatMap((row) => series.map((s) => Number(row[s.key]) || 0)));
  const groupWidth = (width - padding.left - padding.right) / Math.max(1, data.length);
  const barWidth = Math.min(34, (groupWidth - 10) / series.length);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="bar-chart" role="img" aria-label="مخطط أعمدة">
      {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
        const y = padding.top + plotHeight * (1 - tick);
        return (
          <g key={tick}>
            <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke={GRID} strokeWidth={1} />
            <text x={padding.left} y={y - 3} className="chart-axis">
              {valueFormat ? valueFormat(Math.round(max * tick)) : Math.round(max * tick)}
            </text>
          </g>
        );
      })}
      {data.map((row, index) => {
        const groupX = padding.left + index * groupWidth + groupWidth / 2;
        const start = groupX - (barWidth * series.length) / 2;
        return (
          <g key={row.label ?? row.month ?? index}>
            {series.map((s, seriesIndex) => {
              const value = Number(row[s.key]) || 0;
              const barHeight = (value / max) * plotHeight;
              return (
                <rect
                  key={s.key}
                  x={start + seriesIndex * barWidth}
                  y={padding.top + plotHeight - barHeight}
                  width={Math.max(3, barWidth - 3)}
                  height={Math.max(0, barHeight)}
                  rx={4}
                  fill={s.color}
                >
                  <title>{`${s.label}: ${valueFormat ? valueFormat(value) : value}`}</title>
                </rect>
              );
            })}
            <text x={groupX} y={height - 8} textAnchor="middle" className="chart-axis">
              {row.label ?? (row.month ? shortMonth(String(row.month)) : '')}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
