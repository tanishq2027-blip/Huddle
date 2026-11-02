import type { Guest } from '../shared/protocol.ts';

export type CalibrationStatus = 'waiting' | 'active' | 'done' | 'failed';

const SVG = 'http://www.w3.org/2000/svg';
const WIDTH = 360;
const HOST_X = WIDTH / 2;
const HOST_Y = 196;
const RADIUS = 132;
const NAME_LENGTH = 10;

function element<K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number>) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

/** Spreads guests across the upper half circle, so each one faces the host's speaker and mic. */
function angles(count: number): number[] {
  if (count === 1) return [-90];
  const first = -162;
  const last = -18;
  return Array.from({ length: count }, (_, index) => first + ((last - first) * index) / (count - 1));
}

function phone(x: number, y: number, width: number, height: number, rotation: number) {
  return element('rect', {
    x: x - width / 2,
    y: y - height / 2,
    width,
    height,
    rx: width * 0.22,
    transform: `rotate(${rotation} ${x} ${y})`,
    class: 'placement-phone',
  });
}

/** Draws the host in the middle with every guest in a semicircle around it. */
export function drawPlacement(svg: SVGSVGElement, guests: Guest[], statuses: Map<number, CalibrationStatus>) {
  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${WIDTH} 240`);

  const ripples = element('g', { class: 'placement-ripples' });
  for (let ring = 0; ring < 3; ring++) {
    ripples.append(element('circle', { cx: HOST_X, cy: HOST_Y, r: RADIUS, style: `animation-delay: ${ring * 0.6}s` }));
  }
  svg.append(ripples);

  angles(guests.length).forEach((angle, index) => {
    const guest = guests[index];
    const radians = (angle * Math.PI) / 180;
    const x = HOST_X + Math.cos(radians) * RADIUS;
    const y = HOST_Y + Math.sin(radians) * RADIUS;
    const status = statuses.get(guest.id) ?? 'waiting';
    const group = element('g', { class: 'placement-guest', 'data-status': status });

    group.append(element('line', { x1: HOST_X, y1: HOST_Y, x2: x, y2: y, class: 'placement-beam' }));
    group.append(element('circle', { cx: x, cy: y, r: 24, class: 'placement-halo' }));
    group.append(phone(x, y, 16, 28, angle + 90));
    const label = element('text', { x, y: y - 34, 'text-anchor': 'middle', class: 'placement-label' });
    label.textContent = guest.name.length > NAME_LENGTH ? `${guest.name.slice(0, NAME_LENGTH - 1)}…` : guest.name;
    group.append(label);
    svg.append(group);
  });

  const host = element('g', { class: 'placement-host' });
  host.append(element('circle', { cx: HOST_X, cy: HOST_Y, r: 30, class: 'placement-host-glow' }));
  host.append(phone(HOST_X, HOST_Y, 24, 42, 0));
  const hostLabel = element('text', { x: HOST_X, y: HOST_Y + 40, 'text-anchor': 'middle', class: 'placement-label' });
  hostLabel.textContent = 'Host';
  host.append(hostLabel);
  svg.append(host);
}
