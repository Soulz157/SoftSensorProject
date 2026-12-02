'use client'

import { CncMachineSvg } from './machines/cnc-machine'
import { RobotArmSvg } from './machines/robot-arm'
import { SensorSvg } from './machines/sensor'
import { ConveyorSvg } from './machines/conveyor'
import { ReactorSvg } from './machines/reactor'
import {
  STATUS_COLORS,
  type NodeStatus,
} from '../../../../../store/status-colors'
import { cn } from '@/lib/utils'

interface EquipmentMachineProps {
  type: 'reactor' | 'machine' | 'sensor'
  icon: string | undefined
  status: NodeStatus
  label: string
  isoX: number
  isoY: number
  selected: boolean
  onClick: () => void
  isViewMode?: boolean
}

function pickMachineSvg(
  type: EquipmentMachineProps['type'],
  icon: string | undefined,
  status: NodeStatus,
  selected: boolean,
) {
  if (type === 'sensor')
    return <SensorSvg status={status} selected={selected} />
  if (type === 'reactor')
    return <ReactorSvg status={status} selected={selected} />
  if (icon === 'arm') return <RobotArmSvg status={status} selected={selected} />
  if (icon === 'conveyor')
    return <ConveyorSvg status={status} selected={selected} />
  return <CncMachineSvg status={status} selected={selected} />
}

const STATUS_SHADOW: Record<NodeStatus, string> = {
  normal: 'rgba(34, 197, 94, 0.4)',
  warning: 'rgba(245, 158, 11, 0.5)',
  alarm: 'rgba(239, 68, 68, 0.8)',
  offline: 'rgba(148, 163, 184, 0.2)',
}

// The machine bodies already draw with STATUS_COLORS: the tag and shadow use
// the same values, not a second green.
const STATUS_HEX: Record<NodeStatus, string> = STATUS_COLORS

/** The map only ever shows the binary reading (MODEL-SERVE-024-D02). */
const STATUS_WORD = (status: NodeStatus) =>
  status === 'alarm' || status === 'warning' ? 'Abnormal' : 'Normal'

export function EquipmentMachine({
  type,
  icon,
  status,
  label,
  isoX,
  isoY,
  selected,
  onClick,
  isViewMode = false,
}: EquipmentMachineProps) {
  const isAlarm = status === 'alarm'
  const shadowColor = STATUS_SHADOW[status] || STATUS_SHADOW.offline

  return (
    <g
      transform={`translate(${isoX - 50}, ${isoY - 70})`}
      onClick={onClick}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      aria-label={`${label}, ${STATUS_WORD(status).toLowerCase()}`}
      className="group cursor-pointer outline-none"
    >
      {/* Keyboard focus ring: shown on focus-visible only. */}
      <rect
        x={-8}
        y={-30}
        width={116}
        height={150}
        rx={10}
        className="pointer-events-none fill-none stroke-ring stroke-2 opacity-0 group-focus-visible:opacity-100"
      />
      {/* Name tag above the machine in the Equipment view: a status DOT and
          the name. The status word is not drawn here — the legend on the map
          names the dot colours, the tooltip and the accessible name say the
          word. */}
      {isViewMode && (
        <g style={{ pointerEvents: 'none' }}>
          <title>{`${label} — ${STATUS_WORD(status)}`}</title>
          <rect
            x={4}
            y={-25}
            width={92}
            height={20}
            rx={10}
            fill="#0f172a"
            fillOpacity={0.88}
            stroke={STATUS_HEX[status]}
            strokeWidth="1"
          />
          <circle
            cx={15}
            cy={-15}
            r={4}
            fill={STATUS_HEX[status]}
            className={status === 'alarm' ? 'motion-safe:animate-pulse' : ''}
          />
          <text
            x={24}
            y={-11.5}
            fontSize={10}
            fontWeight={600}
            fill="#f8fafc"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
          >
            {label.length > 11 ? label.slice(0, 10) + '…' : label}
          </text>
        </g>
      )}

      {/* CSS Keyframes for alarm pulse */}
      <style>{`
       @keyframes short-bounce {
          0%, 100% {
            transform: translateY(-10px); /* ระยะเด้งขึ้น (ปรับเลขนี้เพื่อเพิ่ม/ลดความสูง) */
            animation-timing-function: cubic-bezier(0.8, 0, 1, 1);
          }
          50% {
            transform: translateY(0);
            animation-timing-function: cubic-bezier(0, 0, 0.2, 1);
          }
        }
        .anim-short-bounce {
          animation: short-bounce 1s infinite;
        }
        @keyframes pulse-node-${status} {
          0%, 100% { 
            filter: drop-shadow(0 0 15px rgba(239, 68, 68, 0.6)); 
            transform: translateY(0px);
          }
          50% { 
            filter: drop-shadow(0 0 30px rgba(239, 68, 68, 1)); 
            transform: translateY(-4px); 
          }
        }
        .anim-alarm-node {
          animation: pulse-node-alarm 1.5s infinite ease-in-out;
        }
      `}</style>

      {/* 2. ห่อ Component เครื่องจักรเพื่อใส่ Hover Lift และ Drop Shadow */}
      <g
        className={cn(
          'transition-all duration-300 group-hover:-translate-y-2',
          isAlarm && 'anim-alarm-equipment',
          selected && 'drop-shadow-[0_0_20px_rgba(59,130,246,0.8)]',
        )}
        style={
          !isAlarm && !selected
            ? { filter: `drop-shadow(0px 15px 15px ${shadowColor})` }
            : undefined
        }
      >
        {pickMachineSvg(type, icon, status, selected)}
      </g>

      {/* 3. Marker บอกว่าโดน Select อยู่ (ลูกศรเด้งๆ ชี้ลงบนหัวเครื่องจักร) */}
      {selected && (
        <path
          d="M 44,-12 L 56,-12 L 50,-2 Z"
          style={{ fill: 'var(--primary)' }}
          className="anim-short-bounce drop-shadow-md"
        />
      )}
    </g>
  )
}
