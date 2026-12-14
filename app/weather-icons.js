const clear = '#fff6db';
const gold = '#ffcb63';
const white = '#f9fcff';
const mist = '#b7d5ea';
const rain = '#71c9ff';
const names = ['晴', '多云', '阴', '阵雨', '雷阵雨', '雷阵雨伴冰雹', '雨夹雪', '小雨',
  '中雨', '大雨', '暴雨', '大暴雨', '特大暴雨', '阵雪', '小雪', '中雪', '大雪', '暴雪', '雾', '冻雨'];

export function weatherName(code) {
  const number = Number(code);
  return names[number] ?? ((number >= 21 && number <= 25) || number === 301 ? '雨'
    : (number >= 26 && number <= 28) || number === 302 ? '雪'
      : number === 99 ? '天气现象暂缺' : '雾或霾');
}

function circle(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function stroke(ctx, points, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.stroke();
}

function cloud(ctx, x, y, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(6, 21);
  ctx.bezierCurveTo(0, 21, 0, 12, 6, 12);
  ctx.bezierCurveTo(8, 3, 21, 3, 23, 12);
  ctx.bezierCurveTo(31, 12, 31, 21, 25, 21);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function sun(ctx, x, y, small = false) {
  const radius = small ? 4.1 : 7.3;
  circle(ctx, x, y, radius, gold);
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const point = distance => [x + distance * Math.cos(angle), y + distance * Math.sin(angle)];
    stroke(ctx, [point(radius + 2.4), point(radius + 4.1)], gold, small ? 1.15 : 1.55);
  }
}

function moon(ctx, x, y, size) {
  ctx.fillStyle = clear;
  ctx.beginPath();
  ctx.moveTo(x + size * .15, y - size);
  ctx.bezierCurveTo(x - size, y - size, x - size * 1.45, y + size * .82, x - size * .12, y + size);
  ctx.bezierCurveTo(x + size * .58, y + size * 1.13, x + size * .98, y + size * .56, x + size, y + size * .09);
  ctx.bezierCurveTo(x + size * .12, y + size * .47, x - size * .62, y - size * .25, x + size * .15, y - size);
  ctx.fill();
}

function snow(ctx, x, y, radius) {
  const point = (angle, distance) => [x + distance * Math.cos(angle), y + distance * Math.sin(angle)];
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3;
    const split = point(angle, radius * .62);
    stroke(ctx, [[x, y], point(angle, radius)], white, radius > 5 ? 1.65 : 1.2);
    if (radius > 5) {
      stroke(ctx, [point(angle - .28, radius), split, point(angle + .28, radius)], white, 1.3);
    }
  }
}

function solarEvent(ctx, kind) {
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.arc(16, 20, 6, Math.PI, 0);
  ctx.fill();
  stroke(ctx, [[5, 23], [27, 23]], gold, 1.6);
  stroke(ctx, [[9, 27], [23, 27]], gold, 1.4);
  stroke(ctx, [[6, 17], [9, 18]], gold, 1.5);
  stroke(ctx, [[23, 18], [26, 17]], gold, 1.5);
  if (kind === 'sunset') {
    stroke(ctx, [[16, 4], [16, 11], [12.5, 7.5]], white, 1.55);
    stroke(ctx, [[16, 11], [19.5, 7.5]], white, 1.55);
  } else {
    stroke(ctx, [[16, 11], [16, 4], [12.5, 7.5]], white, 1.55);
    stroke(ctx, [[16, 4], [19.5, 7.5]], white, 1.55);
  }
}

function form(code) {
  const number = Number(code);
  if (code === 'mix' || number === 6 || number === 19) return 'mix';
  if (number === 0) return 'clear';
  if (number === 1) return 'partly';
  if (number === 2) return 'cloud';
  if (number === 4 || number === 5) return 'storm';
  if ((number >= 13 && number <= 17) || (number >= 26 && number <= 28) || number === 302) return 'snow';
  if ((number >= 3 && number <= 12) || (number >= 21 && number <= 25) || number === 301) return 'rain';
  return 'fog';
}

export function dailyIcon(day) {
  const dayForm = form(day.code);
  const nightForm = form(day.nightCode);
  return (dayForm === 'snow' && nightForm === 'rain') || (dayForm === 'rain' && nightForm === 'snow')
    ? 'mix' : day.code;
}

function observedRain(ctx, amount) {
  ctx.beginPath();
  ctx.moveTo(16, 5);
  ctx.bezierCurveTo(14, 10, 8, 15, 8, 20);
  ctx.bezierCurveTo(8, 31, 24, 31, 24, 20);
  ctx.bezierCurveTo(24, 15, 18, 10, 16, 5);
  ctx.closePath();
  if (amount > 0) {
    ctx.fillStyle = rain;
    ctx.fill();
  } else {
    ctx.lineWidth = 1.65;
    ctx.strokeStyle = mist;
    ctx.stroke();
    if (amount === 0) stroke(ctx, [[10, 25], [22, 13]], mist, 1.5);
    else stroke(ctx, [[13, 20], [19, 20]], mist, 1.5);
  }
}

export function weatherIcon(code, { night = false, event = null, observedPrecipitation } = {}) {
  const icon = document.createElement('canvas');
  icon.className = 'weather-icon';
  const size = 72;
  icon.width = size;
  icon.height = size;
  icon.setAttribute('aria-hidden', 'true');
  const ctx = icon.getContext('2d');
  ctx.scale(size / 32, size / 32);
  if (event) {
    solarEvent(ctx, event);
    return icon;
  }
  if (observedPrecipitation !== undefined) {
    observedRain(ctx, observedPrecipitation);
    return icon;
  }
  const shape = form(code);
  if (shape === 'clear') {
    if (night) moon(ctx, 16, 16, 9.5);
    else sun(ctx, 16, 16);
  } else if (shape === 'partly') {
    if (night) moon(ctx, 23, 10, 6.7);
    else sun(ctx, 23, 10, true);
    cloud(ctx, 0, 3, white);
  } else if (shape === 'cloud') {
    cloud(ctx, 2, 0, mist);
    cloud(ctx, -1, 4, white);
  } else if (shape === 'snow') {
    snow(ctx, 16, 16, 10);
  } else if (shape === 'fog') {
    cloud(ctx, 1, -3, mist);
    stroke(ctx, [[5, 22], [28, 22]], white, 1.6);
    stroke(ctx, [[8, 27], [24, 27]], mist, 1.6);
  } else {
    cloud(ctx, 1, -1, white);
    if (shape === 'storm') {
      stroke(ctx, [[17, 18], [13.5, 24], [18, 24], [14, 30]], gold, 2);
      stroke(ctx, [[24, 23], [22.5, 27.5]], rain, 1.7);
    } else {
      stroke(ctx, [[10, 23], [8, 28]], rain, 1.65);
      if (shape === 'mix') snow(ctx, 17.5, 25.8, 3.2);
      else stroke(ctx, [[17, 23], [15, 28]], rain, 1.65);
      stroke(ctx, [[24, 23], [22, 28]], rain, 1.65);
    }
  }
  return icon;
}
