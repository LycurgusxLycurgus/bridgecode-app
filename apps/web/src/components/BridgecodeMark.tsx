import type { SVGProps } from "react";
import { bridgecodeMarkRects } from "../bridgecodeMark";

export function BridgecodeMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" shapeRendering="crispEdges" fill="currentColor" {...props}>
      {bridgecodeMarkRects.map((rect) => (
        <rect key={`${rect.x}-${rect.y}`} {...rect} />
      ))}
    </svg>
  );
}
