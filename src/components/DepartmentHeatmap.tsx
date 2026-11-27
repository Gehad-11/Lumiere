import * as d3 from 'd3';
import { AlertTriangle, Clock, Flame, Layers, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  DEPARTMENT_LABELS,
  PRIORITY_LABELS,
  TRANSLATIONS,
  type Language,
  type ThemeMode,
} from '../i18n/translations';
import type {
  Department,
  HeatmapCell,
  HeatmapTimeBucket,
  OperationsHeatmapData,
  Priority,
} from '../types';

type HeatmapMetric = 'bottleneck' | 'influx' | 'response';
type HeatmapDimension = 'time' | 'priority';

interface DepartmentHeatmapProps {
  heatmap: OperationsHeatmapData;
  lang: Language;
  theme: ThemeMode;
}

const DEPARTMENT_ORDER: Department[] = [
  'Housekeeping',
  'Maintenance',
  'Room Service',
  'Concierge',
  'Front Desk',
  'Security',
];

function getCellMetricValue(cell: HeatmapCell, metric: HeatmapMetric): number {
  if (cell.ticket_count === 0) return 0;
  if (metric === 'influx') return cell.ticket_count;
  if (metric === 'response') return cell.avg_response_mins;
  return cell.bottleneck_score;
}

function getRiskState(
  cell: HeatmapCell,
  t: (typeof TRANSLATIONS)['en']['manager'] | (typeof TRANSLATIONS)['ar']['manager']
): { label: string; colorClass: string } {
  if (cell.ticket_count === 0) {
    return {
      label: t.heatmapRiskIdle,
      colorClass: 'text-slate-500 dark:text-slate-400',
    };
  }
  if (cell.sla_breach_count > 0 || cell.bottleneck_score >= 65) {
    return {
      label: t.heatmapRiskCritical,
      colorClass: 'text-[#C82838] dark:text-rose-400',
    };
  }
  if (cell.escalated_count > 0 || cell.bottleneck_score >= 40) {
    return {
      label: t.heatmapRiskElevated,
      colorClass: 'text-[#B57B14] dark:text-[#DFBE7A]',
    };
  }
  return {
    label: t.heatmapRiskNominal,
    colorClass: 'text-[#15803D] dark:text-emerald-400',
  };
}

export function DepartmentHeatmap({
  heatmap,
  lang,
  theme,
}: DepartmentHeatmapProps) {
  const t = TRANSLATIONS[lang].manager;
  const isDark = theme === 'dark';
  const gradientId = useId().replace(/:/g, '');

  const [metric, setMetric] = useState<HeatmapMetric>('bottleneck');
  const [dimension, setDimension] = useState<HeatmapDimension>('time');
  const [hoveredCell, setHoveredCell] = useState<HeatmapCell | null>(null);
  const [pinnedCellKey, setPinnedCellKey] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(920);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Track responsive container width cleanly
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const updateWidth = () => {
      const next = Math.max(660, Math.floor(node.getBoundingClientRect().width));
      setContainerWidth(next);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const columns = useMemo<string[]>(() => {
    return dimension === 'time'
      ? heatmap.time_buckets
      : heatmap.priority_buckets;
  }, [dimension, heatmap.priority_buckets, heatmap.time_buckets]);

  const cells = useMemo<HeatmapCell[]>(() => {
    return dimension === 'time' ? heatmap.by_time_window : heatmap.by_priority;
  }, [dimension, heatmap.by_priority, heatmap.by_time_window]);

  const totalTickets = useMemo(
    () => heatmap.department_totals.reduce((acc, row) => acc + row.ticket_count, 0),
    [heatmap.department_totals]
  );

  // Format column header label in active language
  const formatBucketLabel = (bucket: string): string => {
    if (dimension === 'priority') {
      return PRIORITY_LABELS[lang][bucket as Priority] ?? bucket;
    }
    return (
      t.heatmapBuckets[bucket as HeatmapTimeBucket] ?? bucket
    );
  };

  // Resolve pinned cell cleanly against live updates
  const pinnedCell = useMemo(() => {
    if (!pinnedCellKey) return null;
    return (
      cells.find((c) => `${c.department}__${c.bucket}` === pinnedCellKey) ?? null
    );
  }, [cells, pinnedCellKey]);

  const inspectedCell = hoveredCell ?? pinnedCell;

  // Render D3 SVG heatmap matrix, marginal totals, and gradient scale legend
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || totalTickets === 0) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const width = containerWidth;
    const margin = { top: 40, right: 118, bottom: 82, left: 138 };
    const rowHeight = 52;
    const innerHeight = DEPARTMENT_ORDER.length * rowHeight;
    const height = margin.top + innerHeight + margin.bottom;
    const innerWidth = Math.max(360, width - margin.left - margin.right);

    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('width', width).attr('height', height);

    const xScale = d3
      .scaleBand<string>()
      .domain(columns)
      .range([0, innerWidth])
      .padding(0.08);

    const yScale = d3
      .scaleBand<Department>()
      .domain(DEPARTMENT_ORDER)
      .range([0, innerHeight])
      .padding(0.12);

    // Compute metric domain dynamically from real server values
    const nonZeroValues = cells
      .map((c) => getCellMetricValue(c, metric))
      .filter((v) => v > 0);
    const maxVal =
      metric === 'bottleneck'
        ? Math.max(85, d3.max(nonZeroValues) ?? 85)
        : metric === 'influx'
          ? Math.max(3, d3.max(nonZeroValues) ?? 3)
          : Math.max(25, d3.max(nonZeroValues) ?? 25);

    const interpolator =
      metric === 'influx'
        ? isDark
          ? d3.interpolateRgbBasis(['#251D47', '#4E39A8', '#7D60E3', '#B8A4FF'])
          : d3.interpolateRgbBasis(['#EDE8FA', '#B8A4F5', '#6347C2', '#2B1C63'])
        : metric === 'response'
          ? isDark
            ? d3.interpolateRgbBasis(['#164A37', '#9F7423', '#D97706', '#DC2626'])
            : d3.interpolateRgbBasis(['#DDF3E6', '#E9C878', '#D97706', '#C82838'])
          : isDark
            ? d3.interpolateRgbBasis(['#242048', '#8A6928', '#D97706', '#DC2626'])
            : d3.interpolateRgbBasis(['#F4EFE2', '#E2C070', '#D97706', '#C82838']);

    const colorScale = d3
      .scaleSequential<string>()
      .domain([0, maxVal])
      .interpolator(interpolator)
      .clamp(true);

    const emptyFill = isDark ? '#161329' : '#F8F6FC';
    const emptyStroke = isDark ? '#272144' : '#E7E0F4';
    const inkMuted = isDark ? '#94A3B8' : '#64748B';
    const inkPrimary = isDark ? '#F6F2FF' : '#1F1545';
    const hairlineColor = isDark ? '#2B254A' : '#E7E0F4';
    const activeBorder = isDark ? '#F2D79B' : '#1F1545';
    const alertStroke = isDark ? '#FB7185' : '#C82838';

    // Gradient definition for bottom scale bar
    const defs = svg.append('defs');
    const grad = defs
      .append('linearGradient')
      .attr('id', `hm-grad-${gradientId}`)
      .attr('x1', '0%')
      .attr('x2', '100%')
      .attr('y1', '0%')
      .attr('y2', '0%');

    d3.range(0, 1.05, 0.1).forEach((stop) => {
      grad
        .append('stop')
        .attr('offset', `${Math.round(stop * 100)}%`)
        .attr('stop-color', colorScale(stop * maxVal));
    });

    const root = svg
      .append('g')
      .attr('transform', `translate(${margin.left}, ${margin.top})`);

    // Column Header Labels (X-axis)
    root
      .selectAll<SVGTextElement, string>('text.col-label')
      .data(columns)
      .join('text')
      .attr('class', 'col-label')
      .attr('x', (col) => (xScale(col) ?? 0) + xScale.bandwidth() / 2)
      .attr('y', -14)
      .attr('text-anchor', 'middle')
      .attr('fill', inkMuted)
      .style('font-size', '11px')
      .style('font-weight', '600')
      .style('letter-spacing', '0.02em')
      .text((col) => formatBucketLabel(col));

    // Right Marginal Header ("Dept Total")
    root
      .append('text')
      .attr('x', innerWidth + 18)
      .attr('y', -14)
      .attr('text-anchor', 'start')
      .attr('fill', inkMuted)
      .style('font-size', '11px')
      .style('font-weight', '600')
      .text(t.heatmapDeptSummaryCol);

    // Row Labels (Y-axis: Departments)
    root
      .selectAll<SVGTextElement, Department>('text.row-label')
      .data(DEPARTMENT_ORDER)
      .join('text')
      .attr('class', 'row-label')
      .attr('x', -14)
      .attr('y', (dept) => (yScale(dept) ?? 0) + yScale.bandwidth() / 2)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'end')
      .attr('fill', inkPrimary)
      .style('font-size', '12px')
      .style('font-weight', '600')
      .text((dept) => DEPARTMENT_LABELS[lang][dept]);

    // Vertical divider separating heatmap cells from department marginal summary
    root
      .append('line')
      .attr('x1', innerWidth + 8)
      .attr('x2', innerWidth + 8)
      .attr('y1', -4)
      .attr('y2', innerHeight + 4)
      .attr('stroke', hairlineColor)
      .attr('stroke-width', 1);

    // Heatmap Cells via D3 data join
    const cellGroups = root
      .selectAll<SVGGElement, HeatmapCell>('g.heatmap-cell')
      .data(cells, (d) => `${d.department}__${d.bucket}`)
      .join('g')
      .attr('class', 'heatmap-cell')
      .attr(
        'transform',
        (d) => `translate(${xScale(d.bucket) ?? 0}, ${yScale(d.department) ?? 0})`
      )
      .attr('tabindex', 0)
      .attr('role', 'button')
      .attr(
        'aria-label',
        (d) =>
          `${DEPARTMENT_LABELS[lang][d.department]} ${formatBucketLabel(d.bucket)}: ${d.ticket_count} tickets, ${d.avg_response_mins}m avg response`
      )
      .style('cursor', 'pointer');

    const cellW = xScale.bandwidth();
    const cellH = yScale.bandwidth();

    // Cell background rectangles with smooth fill transition
    cellGroups
      .append('rect')
      .attr('width', cellW)
      .attr('height', cellH)
      .attr('rx', 6)
      .attr('ry', 6)
      .attr('fill', (d) => {
        if (d.ticket_count === 0) return emptyFill;
        return colorScale(getCellMetricValue(d, metric));
      })
      .attr('stroke', (d) => {
        const key = `${d.department}__${d.bucket}`;
        if (pinnedCellKey === key) return activeBorder;
        if (d.sla_breach_count > 0 || d.escalated_count > 0) return alertStroke;
        return emptyStroke;
      })
      .attr('stroke-width', (d) => {
        const key = `${d.department}__${d.bucket}`;
        if (pinnedCellKey === key) return 2;
        if (d.sla_breach_count > 0 || d.escalated_count > 0) return 1.5;
        return 1;
      })
      .style('opacity', 0.96);

    // Corner bottleneck indicator triangle for SLA-breached or escalated cells (non-hue encoding)
    cellGroups
      .filter((d) => d.sla_breach_count > 0 || d.escalated_count > 0)
      .append('polygon')
      .attr('points', `${cellW - 12},2 ${cellW - 2},2 ${cellW - 2},12`)
      .attr('fill', (d) => {
        const fill = colorScale(getCellMetricValue(d, metric));
        const lightness = d3.lab(fill).l;
        return lightness < 56 ? '#FEF2F2' : '#991B1B';
      })
      .attr('opacity', 0.92);

    // Primary cell text readout (contrast-computed per cell via D3 Lab lightness)
    cellGroups
      .append('text')
      .attr('x', cellW / 2)
      .attr('y', (d) => (d.ticket_count > 0 ? cellH / 2 - 5 : cellH / 2))
      .attr('dy', '0.35em')
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => {
        if (d.ticket_count === 0) return isDark ? '#475569' : '#CBD5E1';
        const bg = colorScale(getCellMetricValue(d, metric));
        return d3.lab(bg).l < 58 ? '#FFFFFF' : '#1F1545';
      })
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-variant-numeric', 'tabular-nums')
      .style('font-size', (d) => (d.ticket_count > 0 ? '12.5px' : '12px'))
      .style('font-weight', '700')
      .text((d) => {
        if (d.ticket_count === 0) return '—';
        if (metric === 'response') return `${d.avg_response_mins}m`;
        return `${d.ticket_count}`;
      });

    // Secondary dual-encoding line inside populated cells (shows both influx AND response time)
    cellGroups
      .filter((d) => d.ticket_count > 0)
      .append('text')
      .attr('x', cellW / 2)
      .attr('y', cellH / 2 + 10)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => {
        const bg = colorScale(getCellMetricValue(d, metric));
        return d3.lab(bg).l < 58 ? 'rgba(255,255,255,0.88)' : 'rgba(31,21,69,0.78)';
      })
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-variant-numeric', 'tabular-nums')
      .style('font-size', '10px')
      .style('font-weight', '500')
      .text((d) => {
        if (metric === 'response') {
          return lang === 'ar' ? `${d.ticket_count} طلب` : `${d.ticket_count} req`;
        }
        return `${d.avg_response_mins}m`;
      });

    // Interactive pointer & keyboard events
    cellGroups
      .on('mouseenter', function (_event, d) {
        d3.select(this)
          .select('rect')
          .transition()
          .duration(120)
          .attr('stroke', activeBorder)
          .attr('stroke-width', 2);
        setHoveredCell(d);
      })
      .on('mouseleave', function (_event, d) {
        const key = `${d.department}__${d.bucket}`;
        const isPinned = pinnedCellKey === key;
        d3.select(this)
          .select('rect')
          .transition()
          .duration(140)
          .attr('stroke', () => {
            if (isPinned) return activeBorder;
            if (d.sla_breach_count > 0 || d.escalated_count > 0) return alertStroke;
            return emptyStroke;
          })
          .attr('stroke-width', () => {
            if (isPinned) return 2;
            if (d.sla_breach_count > 0 || d.escalated_count > 0) return 1.5;
            return 1;
          });
        setHoveredCell(null);
      })
      .on('focus', (_event, d) => {
        setHoveredCell(d);
      })
      .on('blur', () => {
        setHoveredCell(null);
      })
      .on('click', (_event, d) => {
        const key = `${d.department}__${d.bucket}`;
        setPinnedCellKey((prev) => (prev === key ? null : key));
      })
      .on('keydown', (event: KeyboardEvent, d) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          const key = `${d.department}__${d.bucket}`;
          setPinnedCellKey((prev) => (prev === key ? null : key));
        }
      });

    // Right Marginal Summary per Department
    const deptSummaryMap = new Map(
      heatmap.department_totals.map((row) => [row.department, row])
    );

    const summaryRows = root
      .selectAll<SVGGElement, Department>('g.dept-marginal')
      .data(DEPARTMENT_ORDER)
      .join('g')
      .attr('class', 'dept-marginal')
      .attr(
        'transform',
        (dept) => `translate(${innerWidth + 18}, ${(yScale(dept) ?? 0) + cellH / 2})`
      );

    summaryRows
      .append('text')
      .attr('y', -5)
      .attr('dy', '0.35em')
      .attr('fill', (dept) => {
        const row = deptSummaryMap.get(dept);
        if (!row || row.ticket_count === 0) return inkMuted;
        if (row.sla_breach_count > 0 || row.bottleneck_score >= 65) {
          return isDark ? '#FB7185' : '#C82838';
        }
        return inkPrimary;
      })
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-variant-numeric', 'tabular-nums')
      .style('font-size', '12px')
      .style('font-weight', '700')
      .text((dept) => {
        const row = deptSummaryMap.get(dept);
        if (!row || row.ticket_count === 0) return '0';
        return `${row.ticket_count} · ${row.avg_response_mins}m`;
      });

    summaryRows
      .append('text')
      .attr('y', 10)
      .attr('dy', '0.35em')
      .attr('fill', inkMuted)
      .style('font-size', '10px')
      .text((dept) => {
        const row = deptSummaryMap.get(dept);
        if (!row || row.ticket_count === 0) return t.heatmapRiskIdle;
        if (row.sla_breach_count > 0) {
          return lang === 'ar'
            ? `${row.sla_breach_count} تجاوز SLA`
            : `${row.sla_breach_count} SLA breach`;
        }
        return lang === 'ar' ? `${row.open_count} مفتوح` : `${row.open_count} open`;
      });

    // Bottom Column Totals Row
    const bottomY = innerHeight + 22;
    root
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', innerHeight + 6)
      .attr('y2', innerHeight + 6)
      .attr('stroke', hairlineColor)
      .attr('stroke-width', 1);

    root
      .append('text')
      .attr('x', -14)
      .attr('y', bottomY)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'end')
      .attr('fill', inkMuted)
      .style('font-size', '11px')
      .style('font-weight', '600')
      .text(t.heatmapBucketTotalRow);

    columns.forEach((col) => {
      const colCells = cells.filter((c) => c.bucket === col);
      const countSum = colCells.reduce((s, c) => s + c.ticket_count, 0);
      const weightedResp =
        countSum > 0
          ? Math.round(
              (colCells.reduce(
                (s, c) => s + c.avg_response_mins * c.ticket_count,
                0
              ) /
                countSum) *
                10
            ) / 10
          : 0;

      root
        .append('text')
        .attr('x', (xScale(col) ?? 0) + cellW / 2)
        .attr('y', bottomY)
        .attr('dy', '0.35em')
        .attr('text-anchor', 'middle')
        .attr('fill', countSum > 0 ? inkPrimary : inkMuted)
        .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .style('font-variant-numeric', 'tabular-nums')
        .style('font-size', '11px')
        .style('font-weight', '600')
        .text(countSum > 0 ? `${countSum} · ${weightedResp}m` : '0');
    });

    // Continuous D3 Color Scale Legend Bar at Bottom
    const legendWidth = Math.min(240, innerWidth * 0.45);
    const legendY = innerHeight + 50;
    const legendGroup = root
      .append('g')
      .attr('transform', `translate(0, ${legendY})`);

    legendGroup
      .append('text')
      .attr('x', 0)
      .attr('y', 8)
      .attr('fill', inkMuted)
      .style('font-size', '10.5px')
      .style('font-weight', '500')
      .text(t.heatmapLegendLow);

    legendGroup
      .append('rect')
      .attr('x', 36)
      .attr('y', 0)
      .attr('width', legendWidth)
      .attr('height', 10)
      .attr('rx', 3)
      .attr('fill', `url(#hm-grad-${gradientId})`)
      .attr('stroke', hairlineColor)
      .attr('stroke-width', 0.8);

    const peakLabel =
      metric === 'response'
        ? `${Math.round(maxVal)}m+`
        : metric === 'influx'
          ? `${Math.round(maxVal)}+`
          : `${Math.round(maxVal)}`;

    legendGroup
      .append('text')
      .attr('x', 44 + legendWidth)
      .attr('y', 8)
      .attr('fill', inkMuted)
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-variant-numeric', 'tabular-nums')
      .style('font-size', '10.5px')
      .style('font-weight', '600')
      .text(`${t.heatmapLegendPeak} (${peakLabel})`);

    // Alert corner marker legend item
    const alertLegendX = Math.min(innerWidth - 150, 128 + legendWidth);
    if (alertLegendX > 90 + legendWidth) {
      const markerLegend = legendGroup
        .append('g')
        .attr('transform', `translate(${alertLegendX}, 0)`);
      markerLegend
        .append('polygon')
        .attr('points', '0,0 10,0 10,10')
        .attr('fill', alertStroke);
      markerLegend
        .append('text')
        .attr('x', 16)
        .attr('y', 8)
        .attr('fill', inkMuted)
        .style('font-size', '10.5px')
        .text(
          lang === 'ar' ? 'تجاوز SLA / تصعيد' : 'SLA breach / Escalated'
        );
    }
  }, [
    cells,
    columns,
    containerWidth,
    dimension,
    gradientId,
    heatmap.department_totals,
    isDark,
    lang,
    metric,
    pinnedCellKey,
    t,
    totalTickets,
  ]);

  const summary = heatmap.bottleneck_summary;

  return (
    <section className="luxury-panel rounded-xl overflow-hidden">
      {/* Header & Interactive Controls */}
      <div className="px-6 py-5 border-b border-[#E7E0F4] dark:border-[#2B254A] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
            {t.heatmapTitle}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {t.heatmapSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Metric Segmented Switcher */}
          <div
            className="inline-flex items-center rounded-lg border border-[#E7E0F4] dark:border-[#2B254A] bg-[#F7F4FC] dark:bg-[#141126] p-0.5"
            role="group"
            aria-label="Heatmap metric"
          >
            {(
              [
                { id: 'bottleneck', label: t.heatmapModeBottleneck },
                { id: 'influx', label: t.heatmapModeInflux },
                { id: 'response', label: t.heatmapModeResponse },
              ] as const
            ).map((opt) => {
              const active = metric === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMetric(opt.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1F1545] text-white dark:bg-[#DFBE7A] dark:text-[#140F28]'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#1F1545] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Axis Dimension Segmented Switcher */}
          <div
            className="inline-flex items-center rounded-lg border border-[#E7E0F4] dark:border-[#2B254A] bg-[#F7F4FC] dark:bg-[#141126] p-0.5"
            role="group"
            aria-label="Heatmap grouping dimension"
          >
            {(
              [
                { id: 'time', label: t.heatmapAxisTime },
                { id: 'priority', label: t.heatmapAxisPriority },
              ] as const
            ).map((opt) => {
              const active = dimension === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setDimension(opt.id);
                    setPinnedCellKey(null);
                    setHoveredCell(null);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#6347C2] text-white dark:bg-[#7D60E3] dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#1F1545] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottleneck Executive Summary Strip (Single Elevation, Hairline Dividers, Zero Pills) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#ECE8F7] dark:divide-[#262242] border-b border-[#E7E0F4] dark:border-[#2B254A] bg-[#FBFAFE] dark:bg-[#120F24]">
        <div className="px-5 py-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-[#C82838] dark:text-rose-400 shrink-0" />
            {t.heatmapPrimaryBottleneck}
          </p>
          <p className="mt-1 text-sm font-semibold text-[#1F1545] dark:text-[#F6F2FF] truncate">
            {summary.primary_bottleneck_department
              ? DEPARTMENT_LABELS[lang][summary.primary_bottleneck_department]
              : t.heatmapNominal}
            {summary.primary_bottleneck_department && (
              <span className="ms-2 font-mono text-xs font-normal text-[#C82838] dark:text-rose-400 tabular-nums">
                · {summary.primary_bottleneck_score}/100
              </span>
            )}
          </p>
        </div>

        <div className="px-5 py-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#B58C43] dark:text-[#DFBE7A] shrink-0" />
            {t.heatmapSlowestDept}
          </p>
          <p className="mt-1 text-sm font-semibold text-[#1F1545] dark:text-[#F6F2FF] truncate">
            {summary.slowest_department
              ? DEPARTMENT_LABELS[lang][summary.slowest_department]
              : '—'}
            {summary.slowest_department && (
              <span className="ms-2 font-mono text-xs font-normal text-slate-600 dark:text-slate-300 tabular-nums">
                · {summary.slowest_avg_response_mins}m
              </span>
            )}
          </p>
        </div>

        <div className="px-5 py-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#6347C2] dark:text-[#A98FF5] shrink-0" />
            {t.heatmapHighestInflux}
          </p>
          <p className="mt-1 text-sm font-semibold text-[#1F1545] dark:text-[#F6F2FF] truncate">
            {summary.highest_influx_department
              ? DEPARTMENT_LABELS[lang][summary.highest_influx_department]
              : '—'}
            {summary.highest_influx_department && (
              <span className="ms-2 font-mono text-xs font-normal text-slate-600 dark:text-slate-300 tabular-nums">
                · {summary.highest_influx_count}
              </span>
            )}
          </p>
        </div>

        <div className="px-5 py-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-[#C82838] dark:text-rose-400 shrink-0" />
            {t.heatmapSlaBreaches}
          </p>
          <p
            className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
              summary.breached_ticket_count > 0
                ? 'text-[#C82838] dark:text-rose-400'
                : 'text-[#15803D] dark:text-emerald-400'
            }`}
          >
            {summary.breached_ticket_count > 0
              ? summary.breached_ticket_count
              : `0 · ${t.heatmapNominal}`}
          </p>
        </div>
      </div>

      {/* Main D3 SVG Canvas */}
      {totalTickets === 0 ? (
        <div className="p-10 text-center">
          <p className="text-sm font-medium text-[#1F1545] dark:text-[#F6F2FF]">
            {t.heatmapEmptyTitle}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t.heatmapEmptyBody}
          </p>
        </div>
      ) : (
        <>
          <div
            ref={containerRef}
            className="w-full overflow-x-auto px-4 pt-5 pb-2"
            dir="ltr"
          >
            <svg
              ref={svgRef}
              className="block mx-auto select-none"
              role="img"
              aria-label={t.heatmapTitle}
            />
          </div>

          {/* Anchored Cell Inspector Bar */}
          <div className="px-6 py-3.5 border-t border-[#E7E0F4] dark:border-[#2B254A] bg-[#FBFAFE] dark:bg-[#120F24] min-h-[54px] flex flex-wrap items-center justify-between gap-3">
            {inspectedCell ? (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="font-semibold text-[#1F1545] dark:text-[#F6F2FF]">
                    {DEPARTMENT_LABELS[lang][inspectedCell.department]}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    {formatBucketLabel(inspectedCell.bucket)}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span
                    className={`font-semibold ${getRiskState(inspectedCell, t).colorClass}`}
                  >
                    {getRiskState(inspectedCell, t).label}
                  </span>
                  {pinnedCell && !hoveredCell && (
                    <button
                      type="button"
                      onClick={() => setPinnedCellKey(null)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#6347C2] dark:text-[#DFBE7A] hover:underline cursor-pointer ms-1"
                    >
                      <X className="w-3 h-3" />
                      {t.heatmapUnpin}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>
                    {t.heatmapTicketsLabel}:{' '}
                    <strong className="text-[#1F1545] dark:text-white">
                      {inspectedCell.ticket_count}
                    </strong>
                  </span>
                  <span>
                    {t.heatmapOpenLabel}:{' '}
                    <strong className="text-[#1F1545] dark:text-white">
                      {inspectedCell.open_count}
                    </strong>
                  </span>
                  <span>
                    {t.heatmapAvgRespLabel}:{' '}
                    <strong className="text-[#1F1545] dark:text-white">
                      {inspectedCell.ticket_count > 0
                        ? `${inspectedCell.avg_response_mins}m`
                        : '—'}
                    </strong>
                  </span>
                  <span>
                    {t.heatmapPeakRespLabel}:{' '}
                    <strong className="text-[#1F1545] dark:text-white">
                      {inspectedCell.ticket_count > 0
                        ? `${inspectedCell.max_response_mins}m`
                        : '—'}
                    </strong>
                  </span>
                  {inspectedCell.sla_breach_count > 0 && (
                    <span className="text-[#C82838] dark:text-rose-400 font-semibold">
                      {t.heatmapSlaAlertLabel}: {inspectedCell.sla_breach_count}
                    </span>
                  )}
                  {inspectedCell.escalated_count > 0 && (
                    <span className="text-[#B57B14] dark:text-[#DFBE7A] font-semibold">
                      {t.heatmapEscalatedLabel}: {inspectedCell.escalated_count}
                    </span>
                  )}
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.heatmapInspectorHint}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
