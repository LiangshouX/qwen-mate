import type { CSSProperties, ReactElement } from 'react';
import type { LucideProps } from 'lucide-react';
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Bell,
  Blocks,
  BookOpen,
  Bot,
  Brain,
  Braces,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleStop,
  CircleX,
  Clock,
  Code,
  Command,
  Copy,
  Cpu,
  Database,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  File,
  FileCode,
  FilePenLine,
  FileText,
  Filter,
  FoldVertical,
  Folder,
  FolderOpen,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  Hash,
  HelpCircle,
  History,
  Image,
  Info,
  KeyRound,
  Languages,
  Lightbulb,
  Link,
  List,
  ListTree,
  LoaderCircle,
  MessageSquare,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  Network,
  Package,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquareSplitHorizontal,
  SquareTerminal,
  Star,
  Sun,
  Terminal,
  Trash2,
  TriangleAlert,
  UnfoldVertical,
  Upload,
  User,
  Volume2,
  Wrench,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { ProviderModelIcon } from '../shared/ProviderModelIcon';

type LucideIconComponent = React.ComponentType<LucideProps>;

const ICON_MAP: Record<string, LucideIconComponent> = {
  activity: Activity,
  alert: AlertCircle,
  alertcircle: AlertCircle,
  arrowdown: ArrowDown,
  arrowleft: ArrowLeft,
  arrowright: ArrowRight,
  arrowup: ArrowUp,
  barchart3: BarChart3,
  bell: Bell,
  blocks: Blocks,
  bookopen: BookOpen,
  bot: Bot,
  brain: Brain,
  braces: Braces,
  check: Check,
  checkcircle: CheckCircle2,
  checkcircle2: CheckCircle2,
  chevrondown: ChevronDown,
  chevronright: ChevronRight,
  chevronup: ChevronUp,
  circle: Circle,
  circlealert: CircleAlert,
  circlecheck: CircleCheck,
  circlestop: CircleStop,
  circlex: CircleX,
  clock: Clock,
  code: Code,
  command: Command,
  copy: Copy,
  cpu: Cpu,
  database: Database,
  download: Download,
  ellipsis: Ellipsis,
  externallink: ExternalLink,
  eye: Eye,
  file: File,
  filecode: FileCode,
  filepen: FilePenLine,
  filepenline: FilePenLine,
  filetext: FileText,
  filter: Filter,
  foldvertical: FoldVertical,
  folder: Folder,
  folderopen: FolderOpen,
  gauge: Gauge,
  gitbranch: GitBranch,
  gitcommithorizontal: GitCommitHorizontal,
  globe: Globe,
  hash: Hash,
  help: HelpCircle,
  helpcircle: HelpCircle,
  history: History,
  image: Image,
  info: Info,
  keyround: KeyRound,
  languages: Languages,
  lightbulb: Lightbulb,
  link: Link,
  list: List,
  listtree: ListTree,
  loadercircle: LoaderCircle,
  messagesquare: MessageSquare,
  minus: Minus,
  monitor: Monitor,
  moon: Moon,
  morehorizontal: MoreHorizontal,
  network: Network,
  package: Package,
  palette: Palette,
  panelleftclose: PanelLeftClose,
  panelleftopen: PanelLeftOpen,
  paperclip: Paperclip,
  pause: Pause,
  pencil: Pencil,
  play: Play,
  plug: Plug,
  plus: Plus,
  puzzle: Puzzle,
  refresh: RefreshCw,
  refreshcw: RefreshCw,
  rotateccw: RotateCcw,
  save: Save,
  search: Search,
  send: Send,
  server: Server,
  settings: Settings,
  shield: Shield,
  slidershorizontal: SlidersHorizontal,
  sparkles: Sparkles,
  square: Square,
  squaresplithorizontal: SquareSplitHorizontal,
  squaresplit: SquareSplitHorizontal,
  splithorizontal: SquareSplitHorizontal,
  squareterminal: SquareTerminal,
  star: Star,
  sun: Sun,
  terminal: Terminal,
  trash: Trash2,
  trash2: Trash2,
  trianglealert: TriangleAlert,
  unfoldvertical: UnfoldVertical,
  upload: Upload,
  user: User,
  volume2: Volume2,
  wrench: Wrench,
  x: X,
  xcircle: XCircle,
  zap: Zap,
};

export type AppIconName =
  | 'Activity'
  | 'AlertCircle'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'ArrowUp'
  | 'BarChart3'
  | 'Bell'
  | 'Blocks'
  | 'BookOpen'
  | 'Bot'
  | 'Brain'
  | 'Braces'
  | 'Check'
  | 'CheckCircle2'
  | 'ChevronDown'
  | 'ChevronRight'
  | 'ChevronUp'
  | 'Circle'
  | 'CircleAlert'
  | 'CircleCheck'
  | 'CircleStop'
  | 'CircleX'
  | 'Clock'
  | 'Code'
  | 'Command'
  | 'Copy'
  | 'Cpu'
  | 'Database'
  | 'Download'
  | 'Ellipsis'
  | 'ExternalLink'
  | 'Eye'
  | 'File'
  | 'FileCode'
  | 'FilePenLine'
  | 'FileText'
  | 'Filter'
  | 'FoldVertical'
  | 'Folder'
  | 'FolderOpen'
  | 'Gauge'
  | 'GitBranch'
  | 'GitCommitHorizontal'
  | 'Globe'
  | 'Hash'
  | 'HelpCircle'
  | 'History'
  | 'Image'
  | 'Info'
  | 'KeyRound'
  | 'Languages'
  | 'Lightbulb'
  | 'Link'
  | 'List'
  | 'ListTree'
  | 'LoaderCircle'
  | 'MessageSquare'
  | 'Minus'
  | 'Monitor'
  | 'Moon'
  | 'MoreHorizontal'
  | 'Network'
  | 'Package'
  | 'Palette'
  | 'PanelLeftClose'
  | 'PanelLeftOpen'
  | 'Paperclip'
  | 'Pause'
  | 'Pencil'
  | 'Play'
  | 'Plug'
  | 'Plus'
  | 'Puzzle'
  | 'RefreshCw'
  | 'RotateCcw'
  | 'Save'
  | 'Search'
  | 'Send'
  | 'Server'
  | 'Settings'
  | 'Shield'
  | 'SlidersHorizontal'
  | 'Sparkles'
  | 'Square'
  | 'SquareSplitHorizontal'
  | 'SquareTerminal'
  | 'Star'
  | 'Sun'
  | 'Terminal'
  | 'Trash2'
  | 'TriangleAlert'
  | 'UnfoldVertical'
  | 'Upload'
  | 'User'
  | 'Volume2'
  | 'Wrench'
  | 'X'
  | 'XCircle'
  | 'Zap';

export interface AppIconProps extends Omit<LucideProps, 'ref' | 'strokeWidth'> {
  /** Lucide semantic icon name (PascalCase or kebab/snake/camel variants). */
  name?: AppIconName | string;
  /** Alias for `name` for call sites that read more naturally with `icon`. */
  icon?: AppIconName | string;
  /** Provider/vendor id (qwen, claude, deepseek, openai, ...). */
  provider?: string;
  /** Model id used to resolve a vendor badge when `provider` is absent. */
  modelId?: string;
  /** Provider base URL used for vendor resolution. */
  baseUrl?: string;
  /** Use the colored Lobhub badge variant instead of the monochrome mark. */
  colored?: boolean;
  /** Locked stroke width; defaults to 1.75 for Lucide icons. */
  strokeWidth?: number;
}

function normalizeIconKey(name: string): string {
  return name.replace(/[\s_-]+/g, '').toLowerCase();
}

function renderLucideIcon(
  normalized: string,
  rest: Omit<LucideProps, 'ref'>,
): ReactElement {
  const IconComponent = ICON_MAP[normalized] ?? Circle;
  return (
    <IconComponent
      {...rest}
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

/**
 * Unified icon primitive:
 * - Lucide vector icons locked to 1.75px rounded strokes for UI/tool semantics.
 * - @lobehub/icons vendor/model badges via ProviderModelIcon when provider or
 *   model metadata is supplied.
 */
export function AppIcon({
  name,
  icon,
  provider,
  modelId,
  baseUrl,
  colored = false,
  size = 16,
  strokeWidth,
  className,
  style,
  ...rest
}: AppIconProps) {
  const isProviderIcon = Boolean(provider || modelId || baseUrl);
  if (isProviderIcon) {
    const numericSize = typeof size === 'number' ? size : 16;
    const wrapperStyle: CSSProperties = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flex: 'none',
      lineHeight: 1,
      ...style,
    };
    return (
      <span
        className={className}
        style={wrapperStyle}
        data-app-icon="provider"
        aria-label={rest['aria-label']}
      >
        <ProviderModelIcon
          providerId={provider}
          modelId={modelId}
          baseUrl={baseUrl}
          size={numericSize}
          colored={colored}
        />
      </span>
    );
  }

  const iconName = name ?? icon ?? 'Circle';
  const normalized = normalizeIconKey(String(iconName));
  const lucideProps: LucideProps = {
    ...rest,
    size,
    strokeWidth: strokeWidth ?? 1.75,
    className,
    style,
  };
  return (
    <span data-app-icon="lucide" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
      {renderLucideIcon(normalized, lucideProps)}
    </span>
  );
}

/** Explicit provider badge wrapper for call sites that prefer a dedicated name. */
export function ProviderIcon(props: Omit<AppIconProps, 'provider' | 'name' | 'icon'> & { provider?: string }) {
  return <AppIcon {...props} provider={props.provider ?? 'qwen'} />;
}

export default AppIcon;
