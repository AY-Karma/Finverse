export interface TreemapRect { x: number; y: number; width: number; height: number }

/** Squarified treemap: areas follow `values` (largest first) and tiles stay close to square. Results are percentages of the box. */
export function storyTreemap(values: number[], boxWidth: number, boxHeight: number): TreemapRect[] {
  const total = values.reduce((sum, value) => sum + value, 0)
  if (!(total > 0)) return []
  const areas = values.map((value) => value / total * boxWidth * boxHeight)
  const rects: TreemapRect[] = []
  let x = 0, y = 0, width = boxWidth, height = boxHeight, from = 0
  const worst = (row: number[], side: number) => {
    const sum = row.reduce((all, area) => all + area, 0)
    return Math.max(...row.map((area) => Math.max(side * side * area / (sum * sum), sum * sum / (side * side * area))))
  }
  while (from < areas.length) {
    const side = Math.min(width, height)
    let count = 1
    while (from + count < areas.length && worst(areas.slice(from, from + count + 1), side) <= worst(areas.slice(from, from + count), side)) count++
    const row = areas.slice(from, from + count)
    const depth = row.reduce((sum, area) => sum + area, 0) / side
    let offset = 0
    for (const area of row) {
      const length = area / depth
      rects.push(width >= height ? { x, y: y + offset, width: depth, height: length } : { x: x + offset, y, width: length, height: depth })
      offset += length
    }
    if (width >= height) { x += depth; width -= depth } else { y += depth; height -= depth }
    from += count
  }
  return rects.map((rect) => ({ x: rect.x / boxWidth * 100, y: rect.y / boxHeight * 100, width: rect.width / boxWidth * 100, height: rect.height / boxHeight * 100 }))
}
