import { createElement, type ComponentType } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  BadgeCheck,
  CalendarClock,
  Camera,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  ClipboardList,
  Clock,
  Download,
  FileCheck2,
  FileDown,
  FileText,
  FileUp,
  FolderOpen,
  FolderUp,
  Globe,
  HelpCircle,
  History,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Menu,
  Package,
  PlayCircle,
  Plus,
  ScanLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Table,
  Trash2,
  Wrench,
  X,
} from "lucide-react";

/** Supported semantic icon identifiers mapped cleanly to self-hosted SVG icons. */
export type AppIconName =
  | "add"
  | "archive"
  | "assignment"
  | "check_box"
  | "check_box_outline_blank"
  | "check_circle"
  | "checklist"
  | "chevron_right"
  | "close"
  | "delete_forever"
  | "description"
  | "document_scanner"
  | "download"
  | "drive_folder_upload"
  | "engineering"
  | "error"
  | "event_upcoming"
  | "expand_less"
  | "expand_more"
  | "fact_check"
  | "folder_open"
  | "gpp_bad"
  | "help_outline"
  | "history"
  | "image"
  | "inventory_2"
  | "menu"
  | "photo_camera"
  | "picture_as_pdf"
  | "play_circle"
  | "progress_activity"
  | "public"
  | "radio_button_unchecked"
  | "schedule"
  | "search"
  | "shield_locked"
  | "table_view"
  | "upload_file"
  | "verified"
  | "warning";

type LucideSvgComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const ICON_COMPONENTS = new Map<AppIconName, LucideSvgComponent>([
  ["add", Plus],
  ["archive", Archive],
  ["assignment", ClipboardList],
  ["check_box", CheckSquare],
  ["check_box_outline_blank", Square],
  ["check_circle", CheckCircle2],
  ["checklist", ListChecks],
  ["chevron_right", ChevronRight],
  ["close", X],
  ["delete_forever", Trash2],
  ["description", FileText],
  ["document_scanner", ScanLine],
  ["download", Download],
  ["drive_folder_upload", FolderUp],
  ["engineering", Wrench],
  ["error", AlertCircle],
  ["event_upcoming", CalendarClock],
  ["expand_less", ChevronUp],
  ["expand_more", ChevronDown],
  ["fact_check", FileCheck2],
  ["folder_open", FolderOpen],
  ["gpp_bad", ShieldAlert],
  ["help_outline", HelpCircle],
  ["history", History],
  ["image", ImageIcon],
  ["inventory_2", Package],
  ["menu", Menu],
  ["photo_camera", Camera],
  ["picture_as_pdf", FileDown],
  ["play_circle", PlayCircle],
  ["progress_activity", Loader2],
  ["public", Globe],
  ["radio_button_unchecked", Circle],
  ["schedule", Clock],
  ["search", Search],
  ["shield_locked", ShieldCheck],
  ["table_view", Table],
  ["upload_file", FileUp],
  ["verified", BadgeCheck],
  ["warning", AlertTriangle],
]);

/**
 * Renders a crisp, zero-network SVG icon from `lucide-react` as an inline element.
 * Always sets `aria-hidden="true"` since assistive labels reside on parent controls.
 */
export function AppIcon({ name, className = "w-4 h-4" }: { name: AppIconName; className?: string }) {
  return createElement(ICON_COMPONENTS.get(name) ?? FileText, {
    className,
    "aria-hidden": true,
  });
}
