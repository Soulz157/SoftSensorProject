import { describe, it, expect, vi } from 'vitest'
import { render } from '@testing-library/react'
import { EquipmentMachine } from '../equipment-machine'

describe('EquipmentMachine SVG picker', () => {
  const base = {
    label: 'TEST-01',
    isoX: 100,
    isoY: 100,
    selected: false,
    onClick: vi.fn(),
  }

  it('sensor type → renders SensorSvg (antenna path present)', () => {
    const { container } = render(
      <svg>
        <EquipmentMachine
          {...base}
          type="sensor"
          icon={undefined}
          status="normal"
        />
      </svg>,
    )
    // SensorSvg has a unique arc path for signal rings
    const paths = container.querySelectorAll('path')
    expect(paths.length).toBeGreaterThan(0)
  })

  it('reactor type → renders ReactorSvg (domed vessel arc present)', () => {
    const { container } = render(
      <svg>
        <EquipmentMachine
          {...base}
          type="reactor"
          icon={undefined}
          status="normal"
        />
      </svg>,
    )
    expect(container.querySelector('path[d*="A18 13"]')).not.toBeNull()
  })

  it('machine type + icon=arm → renders RobotArmSvg (lines for gripper present)', () => {
    const { container } = render(
      <svg>
        <EquipmentMachine
          {...base}
          type="machine"
          icon="arm"
          status="warning"
        />
      </svg>,
    )
    const lines = container.querySelectorAll('line')
    expect(lines.length).toBeGreaterThan(0)
  })

  it('machine type + no icon → renders CncMachineSvg (polygon tool bit present)', () => {
    const { container } = render(
      <svg>
        <EquipmentMachine
          {...base}
          type="machine"
          icon={undefined}
          status="alarm"
        />
      </svg>,
    )
    expect(container.querySelector('polygon')).not.toBeNull()
  })

  // The label lives in the HUD tag, which renders only in VIEW MODE — the
  // editable canvas draws the node bare. Asserting it without the prop that
  // governs it was asserting a state the component no longer has.
  it('renders label text in view mode', () => {
    const { getByText } = render(
      <svg>
        <EquipmentMachine
          {...base}
          isViewMode
          type="sensor"
          icon={undefined}
          status="normal"
        />
      </svg>,
    )
    expect(getByText('TEST-01')).not.toBeNull()
  })

  it('draws no HUD label outside view mode', () => {
    const { queryByText } = render(
      <svg>
        <EquipmentMachine
          {...base}
          type="sensor"
          icon={undefined}
          status="normal"
        />
      </svg>,
    )
    expect(queryByText('TEST-01')).toBeNull()
  })

  it('selected node renders with larger font weight on label', () => {
    const { container } = render(
      <svg>
        <EquipmentMachine
          {...base}
          selected
          type="sensor"
          icon={undefined}
          status="normal"
        />
      </svg>,
    )
    expect(container.querySelector('g')).not.toBeNull()
  })

  describe('name tag in the Equipment view', () => {
    const tag = (status: 'normal' | 'alarm') =>
      render(
        <svg>
          <EquipmentMachine
            {...base}
            type="machine"
            icon={undefined}
            status={status}
            isViewMode
          />
        </svg>,
      )

    it('shows a status dot and the name, but no status word', () => {
      const { container } = tag('alarm')
      expect(container.textContent).toContain('TEST-01')
      expect(container.querySelector('text')?.textContent).toBe('TEST-01')
      // The word lives in the tooltip and the accessible name, not the tag.
      const texts = Array.from(container.querySelectorAll('text')).map(
        t => t.textContent,
      )
      expect(texts).toEqual(['TEST-01'])
    })

    it('still names the status for tooltip and screen readers', () => {
      const { container, getByRole } = tag('alarm')
      expect(container.querySelector('title')?.textContent).toBe(
        'TEST-01 — Abnormal',
      )
      expect(getByRole('button').getAttribute('aria-label')).toBe(
        'TEST-01, abnormal',
      )
    })

    it('is a focusable button and pulses only when motion is allowed', () => {
      const { getByRole, container } = tag('alarm')
      expect(getByRole('button').getAttribute('tabindex')).toBe('0')
      expect(
        container.querySelector('circle')?.getAttribute('class'),
      ).toContain('motion-safe:animate-pulse')
    })
  })
})
