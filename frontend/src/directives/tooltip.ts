import { computePosition, flip, offset, shift, type Placement } from "@floating-ui/dom";
import type { Directive, DirectiveBinding } from "vue";

/** The id of the one tooltip element of the application. */
export const TOOLTIP_ID = "app-tooltip";

type TooltipValue = string | null | undefined;

const PLACEMENTS = ["top", "bottom", "left", "right"] as const;

/** The tooltip of an explanation, which is a sentence, in the font of the application. */
const CLASS =
  "fixed top-0 left-0 z-50 max-w-md rounded bg-gray-900 px-2 py-1 text-xs break-words text-white shadow";
/** `v-tooltip.mono`: the tooltip of an id, a value or a formula, in the font they are shown in. */
const MONO_CLASS = `${CLASS} font-mono`;

interface TooltipTarget {
  text: TooltipValue;
  placement: Placement;
  mono: boolean;
  show: (event: MouseEvent) => void;
  focus: () => void;
  hide: () => void;
}

const targets = new WeakMap<HTMLElement, TooltipTarget>();
let tooltip: HTMLDivElement | null = null;
/** The element the tooltip is shown for. */
let owner: HTMLElement | null = null;
let eventDocument: Document | null = null;

function tooltipElement(): HTMLDivElement {
  if (!tooltip?.isConnected) {
    tooltip = document.createElement("div");
    tooltip.id = TOOLTIP_ID;
    tooltip.setAttribute("role", "tooltip");
    tooltip.className = CLASS;
    tooltip.hidden = true;
    document.body.appendChild(tooltip);
  }
  return tooltip;
}

/** The one tooltip element, moved to where it is painted above the element it belongs to. A modal
 * dialog, the help dialog of the report, is painted in the top layer, above everything the page
 * itself paints, whatever its z-index: a tooltip for an element inside it has to live in that
 * dialog, or the backdrop of the dialog covers it. Everything else keeps it in the body. */
function hostedTooltip(el: HTMLElement): HTMLDivElement {
  const tip = tooltipElement();
  const host = el.closest("dialog[open]") ?? el.ownerDocument.body;
  if (tip.parentElement !== host) host.appendChild(tip);
  return tip;
}

function placementOf(binding: DirectiveBinding<TooltipValue>): Placement {
  return PLACEMENTS.find((placement) => binding.modifiers[placement]) ?? "top";
}

async function position(el: HTMLElement, placement: Placement): Promise<void> {
  const tip = tooltipElement();
  const { x, y } = await computePosition(el, tip, {
    strategy: "fixed",
    placement,
    middleware: [offset(4), flip(), shift({ padding: 8 })],
  });
  // the tooltip may have moved on to another element while the position was computed
  if (owner !== el) return;
  tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") hide();
}

function onScroll(): void {
  hide();
}

/** Whether the pointer which moved last is a finger. A finger does not hover, but the browser
 * sends the mouse events of a tap after its touch, a `mouseenter` among them, and no `mouseleave`
 * until the next tap somewhere else: the tooltip of a tapped button would stay over the page.
 * A device with both follows the pointer in use, the mouse hovers again as soon as it moves. */
let touching = false;

/** Where the pointer moved last. A pointer which moves onto an element enters it before its move
 * there is reported, so the `mouseenter` of a hover stands somewhere else than the last move. A
 * pointer which rests while the page changes under it, the dialog it closed by its button or a
 * pane which opens where it is, is entered into whatever is now there at the very place it
 * rested: that is no hover, and its tooltip would stand on the report unasked. */
let rest: { x: number; y: number } | undefined;

/** The element a resting pointer was entered into, whose tooltip is shown once the pointer moves
 * on it: it is already inside, and no `mouseenter` follows. */
let entered: HTMLElement | null = null;

function onPointer(event: Event): void {
  const pointer = event as PointerEvent;
  touching = pointer.pointerType === "touch";
  rest = pointer.clientX === undefined ? undefined : { x: pointer.clientX, y: pointer.clientY };
  if (entered && !touching && event.type === "pointermove") {
    const el = entered;
    entered = null;
    if (el.contains(event.target as Node | null)) show(el);
  }
}

export function observeTooltipDocument(doc: Document): () => void {
  doc.addEventListener("pointerdown", onPointer, { capture: true, passive: true });
  doc.addEventListener("pointermove", onPointer, { capture: true, passive: true });
  return () => {
    doc.removeEventListener("pointerdown", onPointer, { capture: true });
    doc.removeEventListener("pointermove", onPointer, { capture: true });
    if (owner?.ownerDocument === doc) hide();
  };
}
if (typeof document !== "undefined") observeTooltipDocument(document);

/** Show the tooltip for a hover, which a pointer that hovers alone is shown one for, and only
 * when it moved onto the element. */
function hover(el: HTMLElement, event: MouseEvent): void {
  if (touching) return;
  // a pointer event places the pointer to a fraction of a pixel, a mouse event to whole pixels
  if (rest && Math.abs(event.clientX - rest.x) < 1 && Math.abs(event.clientY - rest.y) < 1) {
    entered = el;
    return;
  }
  show(el);
}

function show(el: HTMLElement): void {
  const target = targets.get(el);
  if (!target?.text) return;
  if (owner && owner !== el) owner.removeAttribute("aria-describedby");
  if (eventDocument && eventDocument !== el.ownerDocument) {
    eventDocument.removeEventListener("keydown", onKeydown);
    eventDocument.removeEventListener("scroll", onScroll, { capture: true });
  }
  owner = el;
  eventDocument = el.ownerDocument;
  const tip = hostedTooltip(el);
  tip.textContent = target.text;
  tip.className = target.mono ? MONO_CLASS : CLASS;
  tip.hidden = false;
  el.setAttribute("aria-describedby", TOOLTIP_ID);
  eventDocument.addEventListener("keydown", onKeydown);
  eventDocument.addEventListener("scroll", onScroll, { capture: true, passive: true });
  void position(el, target.placement);
}

/** Show the tooltip for a focus, which only a reader on the keyboard is shown one for: a pointer
 * and a script focus an element as well, and the browser hands the focus back to the element
 * which opened a dialog when it closes, where a tooltip would stand next to a pointer that is
 * somewhere else entirely. `:focus-visible` is the browser's own judgement of this, and the hover
 * covers the pointer. An engine which does not know the selector throws on it and keeps the
 * tooltip it showed for every focus. */
function focus(el: HTMLElement): void {
  let keyboard: boolean;
  try {
    keyboard = el.matches(":focus-visible");
  } catch {
    keyboard = true;
  }
  if (keyboard) show(el);
}

/** Hide the tooltip; with an element only when it is shown for that element. */
function hide(el?: HTMLElement): void {
  if (el && entered === el) entered = null;
  if (el && owner !== el) return;
  if (tooltip) tooltip.hidden = true;
  owner?.removeAttribute("aria-describedby");
  owner = null;
  eventDocument?.removeEventListener("keydown", onKeydown);
  eventDocument?.removeEventListener("scroll", onScroll, { capture: true });
  eventDocument = null;
}

/** `v-tooltip.bottom="text"`: a tooltip on hover and keyboard focus, positioned with
 * Floating UI so that it stays in the viewport. An empty text shows no tooltip. The text is an
 * explanation in the font of the application, `v-tooltip.mono` an id, a value or a formula. */
export const vTooltip: Directive<HTMLElement, TooltipValue> = {
  mounted(el, binding) {
    const target: TooltipTarget = {
      text: binding.value,
      placement: placementOf(binding),
      mono: binding.modifiers.mono === true,
      show: (event: MouseEvent) => hover(el, event),
      focus: () => focus(el),
      hide: () => hide(el),
    };
    targets.set(el, target);
    el.addEventListener("mouseenter", target.show);
    el.addEventListener("focusin", target.focus);
    el.addEventListener("mouseleave", target.hide);
    el.addEventListener("focusout", target.hide);
  },
  updated(el, binding) {
    const target = targets.get(el);
    if (!target) return;
    target.text = binding.value;
    target.placement = placementOf(binding);
    target.mono = binding.modifiers.mono === true;
    if (owner !== el) return;
    if (!target.text) {
      hide(el);
      return;
    }
    const tip = tooltipElement();
    tip.textContent = target.text;
    tip.className = target.mono ? MONO_CLASS : CLASS;
    void position(el, target.placement);
  },
  beforeUnmount(el) {
    const target = targets.get(el);
    if (target) {
      el.removeEventListener("mouseenter", target.show);
      el.removeEventListener("focusin", target.focus);
      el.removeEventListener("mouseleave", target.hide);
      el.removeEventListener("focusout", target.hide);
      targets.delete(el);
    }
    hide(el);
  },
};
