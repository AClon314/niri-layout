/**
 * Unicode display width helpers — delegated to the upstream `term-surface`
 * package so there is a single source of truth across runtimes.
 */
export {
  charDisplayWidth,
  padDisplay,
  sliceDisplay,
  stringDisplayWidth,
  truncateDisplay,
  wrapDisplay,
} from "term-surface";
