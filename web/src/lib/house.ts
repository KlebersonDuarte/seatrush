import type { MapSeat, PriceArea } from './types';

const PITCH = 34;
const DEEPEST = 27;
const SHALLOWEST = 11;
const AUDIENCE_SHAPE = 0.5;
const AREA_GAP = 30;
const SIDE = 70;
const FARTHEST = 0.66;
const NARROWEST_STAGE = 420;
const STAGE_SHAPE = 0.44;
const TOP = 16;

export interface HouseRow {
  key: string;
  scale: number;
  depth: number;
  seats: { id: string; x: number; y: number }[];
}

export interface House {
  width: number;
  height: number;
  stage: { x: number; y: number; width: number; height: number };
  rails: { y: number; width: number }[];
  rows: HouseRow[];
}

export function layOutHouse(seats: MapSeat[], areas: Pick<PriceArea, 'area'>[]): House {
  const groups = areas.map(({ area }) => [
    ...Map.groupBy(
      seats.filter((seat) => seat.area === area),
      (seat) => seat.row,
    ).values(),
  ]);
  const count = groups.reduce((total, rows) => total + rows.length, 0);
  const widest = Math.max(1, ...groups.flatMap((rows) => rows.map((row) => row.length))) * PITCH;
  const stageWidth = Math.max(NARROWEST_STAGE, widest * 0.62);
  const width = Math.max(widest, stageWidth) + 2 * SIDE;
  const center = width / 2;
  const depthOfRow = Math.min(DEEPEST, Math.max(SHALLOWEST, (width * AUDIENCE_SHAPE) / Math.max(1, count)));
  const curve = Math.min(38, widest * 0.06);
  const stage = { x: center - stageWidth / 2, y: TOP, width: stageWidth, height: stageWidth * STAGE_SHAPE };

  const house: House = { width, height: 0, stage, rails: [], rows: [] };
  let y = stage.y + stage.height + curve + 34;
  groups.forEach((rows, group) => {
    const longest = Math.max(0, ...rows.map((row) => row.length)) * PITCH;
    if (group > 0) {
      y += AREA_GAP;
      house.rails.push({ y: y - AREA_GAP * 0.9, width: longest + PITCH });
    }
    rows.forEach((row, index) => {
      const depth = count > 1 ? house.rows.length / (count - 1) : 1;
      const scale = FARTHEST + (1 - FARTHEST) * depth;
      house.rows.push({
        key: `${group} ${index}`,
        scale,
        depth,
        seats: row.map(({ id }, place) => {
          const distance = (place - (row.length - 1) / 2) * PITCH * scale;
          return { id, x: center + distance, y: y - curve * ((2 * distance) / widest) ** 2 };
        }),
      });
      y += depthOfRow * scale;
    });
  });
  house.height = y + 6;
  return house;
}

export function guestOf(seatId: string, kinds: number) {
  let sum = 0;
  for (const character of seatId) sum = (sum * 31 + character.charCodeAt(0)) % 9_973;
  return sum % kinds;
}
