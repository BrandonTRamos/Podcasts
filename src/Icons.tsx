import { memo, type ReactNode } from 'react'

type IconProps = { size?: number }

/** A line icon, drawn in the colour of the text around it. Decorative: the control it sits in carries the name. */
function Icon({ size = 20, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

// Static paths are shared by every instance. Only the frame changes size.
function icon(drawing: ReactNode) {
  return function LineIcon(props: IconProps) {
    return <Icon {...props}>{drawing}</Icon>
  }
}

export const RefreshIcon = memo(icon(
  <>
    <path d="M20 11a8 8 0 1 0-2.3 5.7" />
    <path d="M20 4v7h-7" />
  </>,
))

export const CloseIcon = memo(icon(<path d="M6 6l12 12M6 18 18 6" />))

export const PlusIcon = memo(icon(<path d="M12 5v14M5 12h14" />))

export const SearchIcon = memo(icon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </>,
))

export const LibraryIcon = memo(icon(<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />))

export const LatestIcon = memo(icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </>,
))

export const NextIcon = memo(icon(
  <>
    <path d="M5 5v14l11-7z" fill="currentColor" />
    <path d="M19 5v14" strokeWidth={3} />
  </>,
))

export const OrderIcon = memo(icon(<path d="M3 5h10M3 12h6M3 19h10M13 9l5 3-5 3zM21 9v6" />))

export const QueueIcon = memo(icon(
  <>
    <path d="M4 6h16M4 12h16M4 18h9" />
    <path d="M17 15.5l4 2.5-4 2.5z" fill="currentColor" />
  </>,
))

export const DownloadIcon = memo(icon(<path d="M12 4v11M7 11l5 5 5-5M5 20h14" />))

/** A down arrow cut out of a solid disc, so that whatever is behind shows through it. */
export const DownloadedIcon = memo(icon(
  <path
    fill="currentColor"
    fillRule="evenodd"
    stroke="none"
    d="M12 1a11 11 0 1 0 0 22a11 11 0 1 0 0-22zm-1.3 5.5v6.6l-2.3-2.3-1.8 1.8 5.4 5.4 5.4-5.4-1.8-1.8-2.3 2.3V6.5z"
  />,
))

export const ChevronLeftIcon = memo(icon(<path d="M15 6l-6 6 6 6" />))

export const ChevronRightIcon = memo(icon(<path d="M9 6l6 6-6 6" />))

export const ChevronDownIcon = memo(icon(<path d="M6 9l6 6 6-6" />))

/** A star, filled when `filled`: a favorite. */
export const StarIcon = ({ filled = false, ...props }: IconProps & { filled?: boolean }) => (
  <Icon {...props}>
    <path
      d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"
      fill={filled ? 'currentColor' : 'none'}
    />
  </Icon>
)

/** An "i" in a circle: more about what it sits beside. */
export const InfoIcon = memo(icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.75h.01" strokeWidth={2.6} />
    <path d="M10.5 11.25H12V16M10 16h4" />
  </>,
))

export const CheckIcon = memo(icon(<path d="M5 12.5l4.5 4.5L19 7.5" />))

export const PlayIcon = memo(icon(<path d="M8 5.5v13l11-6.5z" fill="currentColor" />))

export const PauseIcon = memo(icon(<path d="M8 5.5v13M16 5.5v13" strokeWidth={3.2} />))

export const MoreIcon = memo(icon(
  <>
    <circle cx="5" cy="12" r="1.4" fill="currentColor" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    <circle cx="19" cy="12" r="1.4" fill="currentColor" />
  </>,
))

/** The handle of a row that can be dragged. */
export const HandleIcon = memo(icon(<path d="M4 8h16M4 12h16M4 16h16" />))

/** The number of seconds a skip moves by, set inside its arrow. */
function SkipSeconds({ seconds }: { seconds: number }) {
  return (
    <text x="12" y="15.2" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="currentColor" stroke="none">
      {seconds}
    </text>
  )
}

export const SkipBackIcon = ({ seconds, ...props }: IconProps & { seconds: number }) => (
  <Icon {...props}>
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <SkipSeconds seconds={seconds} />
  </Icon>
)

export const SkipForwardIcon = ({ seconds, ...props }: IconProps & { seconds: number }) => (
  <Icon {...props}>
    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
    <SkipSeconds seconds={seconds} />
  </Icon>
)

export const SettingsIcon = memo(icon(
  <>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </>,
))

export const PlayNextIcon = memo(icon(
  <>
    <path d="M4 6l5 3-5 3z" fill="currentColor" />
    <path d="M13 9h7M4 16h16M4 20.5h10" />
  </>,
))

export const AddToQueueIcon = memo(icon(
  <>
    <path d="M4 5h16M4 10h16M13 18h7" />
    <path d="M4 15l5 3-5 3z" fill="currentColor" />
  </>,
))

export const CheckCircleIcon = memo(icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12.5l2.8 2.8L16 9.5" />
  </>,
))

export const UndoIcon = memo(icon(<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />))

export const ScissorsIcon = memo(icon(
  <>
    <circle cx="6" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" />
  </>,
))

export const BroadcastIcon = memo(icon(
  <>
    <circle cx="12" cy="12" r="2" />
    <path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5" />
  </>,
))
