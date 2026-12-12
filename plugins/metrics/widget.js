import {escapeHtml, mountPagedRecords} from '/widget-kit.js?v=0.14.0';

export function mount(args) {
  args.element.classList.toggle('metrics-large', args.config.largeReadings === true);
  const format = new Intl.NumberFormat(undefined, {maximumFractionDigits:args.config.precision ?? 1});
  mountPagedRecords({
    ...args, field:'metrics', name:'Metrics', rowHeight:104,
    renderError() {
      const interval = escapeHtml(args.config.refreshSeconds || 60);
      return `<div class="metric-unavailable" role="status"><strong>No reading</strong><span>Retries every ${interval}s</span></div>`;
    },
    renderItem(item) {
      const unknown = item.value === null;
      const warning = !unknown && (
        (item.warningAbove !== null && item.value > item.warningAbove) ||
        (item.warningBelow !== null && item.value < item.warningBelow)
      );
      const state = unknown ? 'unknown' : warning ? 'warning' : 'normal';
      const value = unknown ? 'Unknown' : format.format(item.value);
      const unit = !unknown && item.unit ? ' <small>' + escapeHtml(item.unit) + '</small>' : '';
      const detail = [item.detail, warning && 'Warning'].filter(Boolean).join(' · ');
      return `<article class="metric-reading" data-state="${state}"><strong>${escapeHtml(item.label)}</strong><div class="metric-value">${value}${unit}</div><span>${escapeHtml(detail)}</span></article>`;
    }
  });
}
