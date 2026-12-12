import {contentPlugin, text, numeric} from '../../src/core/content-plugin.js';

export function metricState(item) {
  if (item.value === null) return 'Unknown';
  const warning = (item.warningAbove !== null && item.value > item.warningAbove) ||
    (item.warningBelow !== null && item.value < item.warningBelow);
  return warning ? 'Warning' : 'Normal';
}

function nativeReading(item, precision) {
  if (item.value === null) return `${item.label}: Unknown`;
  const unit = item.unit ? ' ' + item.unit : '';
  return `${item.label}: ${item.value.toFixed(precision)}${unit} · ${metricState(item)}`;
}

export function createPlugin({config, context}) {
  return contentPlugin({
    id:'metrics', name:'Metrics', config, context, field:'metrics',
    demo:[
      {label:'Room temperature',value:21.5,unit:'°C',detail:'Sample reading',warningAbove:27},
      {label:'Visitors today',value:128,unit:'people',detail:'Sample count'},
      {label:'Orders waiting',value:0,detail:'Sample queue'}
    ],
    normalize:item => ({
      label:text(item.label,'Metric name',100,true),
      value:numeric(item.value,'Metric value'),
      unit:text(item.unit,'Metric unit',30),
      detail:text(item.detail,'Metric description'),
      warningAbove:numeric(item.warningAbove,'Warning threshold'),
      warningBelow:numeric(item.warningBelow,'Warning threshold')
    }),
    nativeView:({data,options}) => ({
      title:options.title || 'Metrics',
      lines:data.metrics.slice(0,12).map(item => ({text:nativeReading(item, options.precision ?? 1), kind:'body'}))
    })
  });
}
