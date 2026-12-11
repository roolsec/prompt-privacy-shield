export type IconName =
  | "shield"
  | "shieldCheck"
  | "shieldAlert"
  | "eye"
  | "eyeOff"
  | "x"
  | "minimize"
  | "power"
  | "plus"
  | "chevronDown"
  | "chevronUp";

export function createSvgIcon(name: IconName, size = 15): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const addPath = (d: string): void => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  };

  const addCircle = (cx: string, cy: string, r: string): void => {
    const c = document.createElementNS(ns, "circle");
    c.setAttribute("cx", cx);
    c.setAttribute("cy", cy);
    c.setAttribute("r", r);
    svg.appendChild(c);
  };

  switch (name) {
    case "shield":
      addPath("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z");
      break;
    case "shieldCheck":
      addPath("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z");
      addPath("m9 12 2 2 4-4");
      break;
    case "shieldAlert":
      addPath("M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z");
      addPath("M12 8v4");
      addPath("M12 16h.01");
      break;
    case "eye":
      addPath("M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z");
      addCircle("12", "12", "3");
      break;
    case "eyeOff":
      addPath("M9.88 9.88a3 3 0 1 0 4.24 4.24");
      addPath(
        "M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"
      );
      addPath(
        "M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"
      );
      addPath("M2 2l20 20");
      break;
    case "x":
      addPath("M18 6 6 18");
      addPath("m6 6 12 12");
      break;
    case "minimize":
      addPath("M5 12h14");
      break;
    case "power":
      addPath("M18.36 6.64a9 9 0 1 1-12.73 0");
      addPath("M12 2v10");
      break;
    case "plus":
      addPath("M12 5v14");
      addPath("M5 12h14");
      break;
    case "chevronDown":
      addPath("m6 9 6 6 6-6");
      break;
    case "chevronUp":
      addPath("m18 15-6-6-6 6");
      break;
  }
  return svg;
}
