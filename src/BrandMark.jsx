import { useEffect, useId, useRef } from 'react';

const canonicalPath = 'M113 140c7-14 10-26 4-42-4-11-9-22-8-36 2-20 17-39 33-47 8-4 14 0 12 9-6 18-2 28 6 45 10 24 8 49-8 67-6 7-14 12-23 15-13 5-21 0-16-11Z';
const contour = [
  ['M', 113.0, 140.0],
  ['C', 120.0, 126.0, 123.0, 114.0, 117.0, 98.0],
  ['C', 113.0, 87.0, 108.0, 76.0, 109.0, 62.0],
  ['C', 111.0, 42.0, 126.0, 23.0, 142.0, 15.0],
  ['C', 150.0, 11.0, 156.0, 15.0, 154.0, 24.0],
  ['C', 148.0, 42.0, 152.0, 52.0, 160.0, 69.0],
  ['C', 170.0, 93.0, 168.0, 118.0, 152.0, 136.0],
  ['C', 146.0, 143.0, 138.0, 148.0, 129.0, 151.0],
  ['C', 116.0, 156.0, 108.0, 151.0, 113.0, 140.0],
  ['Z'],
];

const clamp = (value) => Math.min(1, Math.max(0, value));

// The flame moves for a short entrance only, then settles on its canonical shape.
const entranceSeconds = 4;
const settleSeconds = 1;

function sway(x, y, seconds, amount) {
  const height = clamp((140 - y) / 125);
  const lean = Math.sin(seconds * 3.1) * 7 + Math.sin(seconds * 5.2 + 0.8) * 2.3;
  const ripple = Math.sin(seconds * 7.7 - height * 4.3) * 3.3;
  const stretch = Math.sin(seconds * 3.8 - height * 1.8) * 4.6 + Math.sin(seconds * 5.1) * 2.2;
  const breathe = Math.sin(seconds * 4.2 - height * 3.1) * 0.09;
  return [
    x + amount * (height * (lean + ripple) + (x - 132) * height * breathe),
    y - amount * height * height * stretch,
  ];
}

function burningPath(seconds, amount) {
  return contour.map(([command, ...coordinates]) => {
    const warped = [];
    for (let index = 0; index < coordinates.length; index += 2) {
      warped.push(...sway(coordinates[index], coordinates[index + 1], seconds, amount)
        .map((value) => Math.round(value * 100) / 100));
    }
    return command + warped.join(' ');
  }).join(' ');
}

function paintFrame(seconds, flame, flameClip, heat, embers) {
  const amount = clamp((entranceSeconds - seconds) / settleSeconds);
  const path = burningPath(seconds, amount);
  flame.setAttribute('d', path);
  flameClip.setAttribute('d', path);
  heat.setAttribute('cx', 133 + 5 * Math.sin(seconds * 4.1));
  heat.setAttribute('cy', 111 + 12 * Math.sin(seconds * 3.0 + 1.2));
  heat.setAttribute('opacity', amount * (0.43 + 0.21 * Math.sin(seconds * 4.4 + 0.6)));

  embers.forEach((ember, index) => {
    const period = index ? 3.52 : 2.84;
    const age = (seconds + index * 1.53) % period;
    const life = index ? 0.75 : 0.94;
    const ratio = clamp(age / life);
    const opacity = age < life ? amount * Math.sin(Math.PI * ratio) * (index ? 0.66 : 0.8) : 0;
    ember.setAttribute('cx', 143 + index * 7 + ratio * (index ? 14 : -9) + 2.2 * Math.sin(ratio * 7));
    ember.setAttribute('cy', 66 - ratio * (index ? 28 : 48));
    ember.setAttribute('opacity', opacity);
  });
}

export default function BrandMark({ reducedMotion }) {
  const id = useId();
  const gradient = `flamme-${id}`;
  const clip = `flamme-contour-${id}`;
  const glow = `flamme-lueur-${id}`;
  const logo = useRef(null);
  const flame = useRef(null);
  const flameClip = useRef(null);
  const heat = useRef(null);

  useEffect(() => {
    if (reducedMotion || !('IntersectionObserver' in window)) return;
    const mark = logo.current;
    const shape = flame.current;
    const mask = flameClip.current;
    const core = heat.current;
    const embers = mark.querySelectorAll('[data-ember]');
    let visible = false;
    let frame = null;
    let lastTime = null;
    let seconds = 0;
    let settled = false;

    function stop() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      lastTime = null;
    }

    function settle() {
      settled = true;
      shape.setAttribute('d', canonicalPath);
      mask.setAttribute('d', canonicalPath);
      core.setAttribute('opacity', '0');
      embers.forEach((ember) => ember.setAttribute('opacity', '0'));
    }

    function tick(now) {
      frame = null;
      if (!visible || document.hidden) return;
      if (lastTime !== null) seconds += Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      if (seconds >= entranceSeconds) {
        settle();
        return;
      }
      paintFrame(seconds, shape, mask, core, embers);
      frame = requestAnimationFrame(tick);
    }

    function sync() {
      if (settled) return;
      if (!visible || document.hidden) stop();
      else if (frame === null) {
        mark.setAttribute('data-words-enter', '');
        frame = requestAnimationFrame(tick);
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(mark);
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      shape.setAttribute('d', canonicalPath);
      mask.setAttribute('d', canonicalPath);
      core.setAttribute('opacity', '0');
      embers.forEach((ember) => ember.setAttribute('opacity', '0'));
    };
  }, [reducedMotion]);

  return (
    <svg ref={logo} className="brand-mark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 657 289" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="22%" y1="100%" x2="67%" y2="0%">
          <stop offset="0%" stopColor="#166442" />
          <stop offset="23%" stopColor="#20914B" />
          <stop offset="53%" stopColor="#D33432" />
          <stop offset="70%" stopColor="#EB5730" />
          <stop offset="100%" stopColor="#F4CC31" />
        </linearGradient>
        <clipPath id={clip}><path ref={flameClip} d={canonicalPath} /></clipPath>
        <radialGradient id={glow}>
          <stop stopColor="#F4CC31" stopOpacity=".72" />
          <stop offset="100%" stopColor="#F4CC31" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g transform="translate(6 20) scale(1.06)">
        <path fill="currentColor" d="M21 176c3-13 15-25 20-41 7-23-9-38-8-60 1-23 17-45 35-55 7-4 15 1 12 10-6 22-2 34 6 52 11 26 10 46-4 68-3 5-7 12-9 18h156c11 0 14 7 8 17-15 25-40 45-73 45H85c-36 0-72-22-64-54Z" />
        <path ref={flame} fill={`url(#${gradient})`} d={canonicalPath} />
        <circle ref={heat} r="34" opacity="0" fill={`url(#${glow})`} clipPath={`url(#${clip})`} />
        <circle data-ember="" r="2.2" fill="#F4CC31" opacity="0" />
        <circle data-ember="" r="1.7" fill="#EB5730" opacity="0" />
      </g>
      <g fill="currentColor" transform="translate(278 15) scale(1.18)" className="brand-word brand-lilou">
        <path d="M5 14 C5 7 8 4 15 4 L24 3 C31 3 34 6 34 13 L33 68 C33 73 35 76 40 76 L60 74 C67 73 70 76 70 83 L69 90 C68 96 64 99 57 99 L15 100 C8 100 5 96 5 89 Z" transform="translate(0 0)" fillRule="evenodd" />
        <path d="M6 37 C7 32 10 30 16 30 L23 30 C29 30 32 33 32 39 L32 91 C32 97 29 100 23 100 L15 100 C9 100 6 97 6 91 Z M7 14 C7 7 11 4 19 4 C27 4 32 8 32 15 C32 22 27 26 19 26 C11 26 7 22 7 14 Z" transform="translate(72 0)" fillRule="evenodd" />
        <path d="M5 13 C5 7 8 4 14 4 L22 3 C28 3 31 6 31 12 L30 73 C30 77 31 80 35 81 C39 82 41 85 40 90 L39 94 C38 98 34 100 28 100 L24 100 C11 100 5 92 5 80 Z" transform="translate(107 0)" fillRule="evenodd" />
        <path d="M35 29 C57 28 71 42 71 65 C71 88 57 101 34 101 C12 101 1 87 1 67 C1 47 12 31 35 29 Z M35 51 C27 51 24 58 24 67 C24 76 27 80 35 80 C43 80 47 74 47 65 C47 56 43 51 35 51 Z" transform="translate(151 0)" fillRule="evenodd" />
        <path d="M3 39 C3 33 6 30 12 30 L19 30 C25 30 28 33 28 40 L28 68 C28 76 31 80 38 80 C46 80 50 76 50 67 L50 40 C50 33 53 30 59 30 L66 30 C72 30 75 33 75 39 L74 91 C74 97 71 100 65 100 L59 100 C55 100 53 98 51 94 C46 99 39 102 30 101 C13 101 3 90 3 73 Z" transform="translate(226 0)" fillRule="evenodd" />
      </g>
      <g fill="currentColor" transform="translate(278 145) scale(1.18)" className="brand-word brand-grill">
        <path d="M54 2 C71 2 86 9 95 20 C98 24 98 29 94 33 L85 39 C81 42 77 42 73 38 C68 33 62 28 54 28 C39 28 30 38 30 53 C30 68 39 77 53 77 C64 77 71 72 74 64 C68 66 60 66 54 65 C49 64 46 60 46 55 C46 49 50 46 56 46 C72 46 85 43 95 40 C101 38 104 41 104 47 C104 79 84 102 53 102 C23 102 4 82 4 53 C4 22 25 2 54 2 Z" transform="translate(0 0)" fillRule="evenodd" />
        <path d="M5 39 C5 33 8 30 14 30 L19 30 C24 30 27 33 28 37 C33 32 39 29 47 29 C52 29 55 32 55 37 L54 45 C53 51 50 54 44 54 C34 53 30 59 30 70 L30 91 C30 97 27 100 21 100 L14 100 C8 100 5 97 5 91 Z" transform="translate(105 0)" fillRule="evenodd" />
        <path d="M6 37 C7 32 10 30 16 30 L23 30 C29 30 32 33 32 39 L32 91 C32 97 29 100 23 100 L15 100 C9 100 6 97 6 91 Z M7 14 C7 7 11 4 19 4 C27 4 32 8 32 15 C32 22 27 26 19 26 C11 26 7 22 7 14 Z" transform="translate(163 0)" fillRule="evenodd" />
        <path d="M5 13 C5 7 8 4 14 4 L22 3 C28 3 31 6 31 12 L30 73 C30 77 31 80 35 81 C39 82 41 85 40 90 L39 94 C38 98 34 100 28 100 L24 100 C11 100 5 92 5 80 Z" transform="translate(199 0)" fillRule="evenodd" />
        <path d="M5 13 C5 7 8 4 14 4 L22 3 C28 3 31 6 31 12 L30 73 C30 77 31 80 35 81 C39 82 41 85 40 90 L39 94 C38 98 34 100 28 100 L24 100 C11 100 5 92 5 80 Z" transform="translate(242 0)" fillRule="evenodd" />
      </g>
    </svg>
  );
}
