import React from "react";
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

/**
 * Renders a crisp, zero-network SVG icon from `lucide-react` as an inline element.
 * Always sets `aria-hidden="true"` since assistive labels reside on parent controls.
 */
export function AppIcon({
  name,
  className = "w-4 h-4",
}: {
  name: AppIconName;
  className?: string;
}) {
  switch (name) {
    case "add":
      return <Plus className={className} aria-hidden={true} />;
    case "archive":
      return <Archive className={className} aria-hidden={true} />;
    case "assignment":
      return <ClipboardList className={className} aria-hidden={true} />;
    case "check_box":
      return <CheckSquare className={className} aria-hidden={true} />;
    case "check_box_outline_blank":
      return <Square className={className} aria-hidden={true} />;
    case "check_circle":
      return <CheckCircle2 className={className} aria-hidden={true} />;
    case "checklist":
      return <ListChecks className={className} aria-hidden={true} />;
    case "chevron_right":
      return <ChevronRight className={className} aria-hidden={true} />;
    case "close":
      return <X className={className} aria-hidden={true} />;
    case "delete_forever":
      return <Trash2 className={className} aria-hidden={true} />;
    case "description":
      return <FileText className={className} aria-hidden={true} />;
    case "document_scanner":
      return <ScanLine className={className} aria-hidden={true} />;
    case "download":
      return <Download className={className} aria-hidden={true} />;
    case "drive_folder_upload":
      return <FolderUp className={className} aria-hidden={true} />;
    case "engineering":
      return <Wrench className={className} aria-hidden={true} />;
    case "error":
      return <AlertCircle className={className} aria-hidden={true} />;
    case "event_upcoming":
      return <CalendarClock className={className} aria-hidden={true} />;
    case "expand_less":
      return <ChevronUp className={className} aria-hidden={true} />;
    case "expand_more":
      return <ChevronDown className={className} aria-hidden={true} />;
    case "fact_check":
      return <FileCheck2 className={className} aria-hidden={true} />;
    case "folder_open":
      return <FolderOpen className={className} aria-hidden={true} />;
    case "gpp_bad":
      return <ShieldAlert className={className} aria-hidden={true} />;
    case "help_outline":
      return <HelpCircle className={className} aria-hidden={true} />;
    case "history":
      return <History className={className} aria-hidden={true} />;
    case "image":
      return <ImageIcon className={className} aria-hidden={true} />;
    case "inventory_2":
      return <Package className={className} aria-hidden={true} />;
    case "menu":
      return <Menu className={className} aria-hidden={true} />;
    case "photo_camera":
      return <Camera className={className} aria-hidden={true} />;
    case "picture_as_pdf":
      return <FileDown className={className} aria-hidden={true} />;
    case "play_circle":
      return <PlayCircle className={className} aria-hidden={true} />;
    case "progress_activity":
      return <Loader2 className={className} aria-hidden={true} />;
    case "public":
      return <Globe className={className} aria-hidden={true} />;
    case "radio_button_unchecked":
      return <Circle className={className} aria-hidden={true} />;
    case "schedule":
      return <Clock className={className} aria-hidden={true} />;
    case "search":
      return <Search className={className} aria-hidden={true} />;
    case "shield_locked":
      return <ShieldCheck className={className} aria-hidden={true} />;
    case "table_view":
      return <Table className={className} aria-hidden={true} />;
    case "upload_file":
      return <FileUp className={className} aria-hidden={true} />;
    case "verified":
      return <BadgeCheck className={className} aria-hidden={true} />;
    case "warning":
      return <AlertTriangle className={className} aria-hidden={true} />;
  }
}
