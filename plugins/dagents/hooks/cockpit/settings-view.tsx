import type { EngineInterface, RenderChildren, RenderElement } from 'claude-code'

import type { SettingValue, ViewRow } from './config'

// The engine refuses to pass `$` across an import, so this module draws from
// the surface's element table and reports every press through a callback.
type Elements = ReturnType<EngineInterface['ui']['resolve']>

const LABEL_WIDTH = 16
const INDENT = 2
const CARD = '#8080800f'
const ACCENT = 'permission'

/** What the settings view shows. */
export type SettingsModel = {
  tabs: readonly string[]
  tab: string
  /** Drawn dim beside the open group's name. */
  hint: string | null
  rows: readonly ViewRow[]
  isHelpShown: boolean
  /** The key whose value is being typed, and why the last entry was refused. */
  editing: string | null
  error: string | null
  isConfirmingReset: boolean
  /** Whether the surface has a text field. */
  canType: boolean
  /** The desktop app: its own dropdowns and fields, spaced by its own scale. */
  isDesktop: boolean
  /** Saved or environment values the settings in force ignored. */
  problems: readonly string[]
  /** Controls the caller draws itself, by key, in place of the schema's. */
  custom: Readonly<Record<string, RenderChildren>>
  /** Drawn above the open group's rows. */
  top: RenderChildren
}

/** What each press does. */
export type SettingsActions = {
  openTab: (tab: string) => unknown
  set: (key: string, value: SettingValue) => unknown
  step: (key: string, direction: 1 | -1) => unknown
  edit: (key: string | null) => unknown
  submit: (key: string, text: string) => unknown
  reset: (key: string) => unknown
  toggleHelp: () => unknown
  askResetGroup: () => unknown
  resetGroup: () => unknown
  cancelReset: () => unknown
  back: () => unknown
}

/** The cockpit's settings: a tab for each group, the open group's rows, and the footer. */
export function drawSettings(table: Elements, model: SettingsModel, act: SettingsActions): RenderElement {
  const { Box, Button, Text } = table
  const Input = 'Input' in table ? table.Input : undefined
  const Select = model.isDesktop && 'Select' in table ? table.Select : undefined
  const isNative = Select !== undefined
  const press = (key: string, label: string, onPress: () => unknown, look: { hotkey?: string; isMain?: boolean; isOff?: boolean } = {}) => (
    <Button key={key} label={label} hotkey={look.hotkey} variant={look.isMain ? 'primary' : undefined} dimColor={look.isOff} onPress={onPress} />
  )

  const control = (row: ViewRow): RenderChildren => {
    if (row.lockedBy !== null) {
      return [
        <Text key={`set-${row.key}-value`} bold>{`${row.shown} `}</Text>,
        <Text key={`set-${row.key}-lock`} dimColor>
          {row.lockedBy}
        </Text>,
      ]
    }
    if (row.kind === 'toggle') {
      const isOn = row.value === true
      return press(`set-${row.key}-toggle`, isOn ? '● On' : '○ Off', () => act.set(row.key, !isOn), { isMain: isOn, isOff: !isOn })
    }
    if (row.kind === 'choices') {
      return row.values.map(choice =>
        press(`set-${row.key}-${choice}`, choice, () => act.set(row.key, choice), { isMain: row.value === choice, isOff: row.value !== choice }),
      )
    }
    if (model.editing === row.key && Input !== undefined) {
      return [
        <Input key={`set-${row.key}-input`} placeholder={String(row.value)} submitLabel="save" autoFocus onSubmit={(text: string) => act.submit(row.key, text)} />,
        press(`set-${row.key}-cancel`, 'Cancel', () => act.edit(null)),
      ]
    }
    const edit = model.canType && press(`set-${row.key}-edit`, 'Edit', () => act.edit(row.key), { isOff: true })
    if (row.kind === 'stepper') {
      return [
        <Text key={`set-${row.key}-value`} bold>
          {row.shown.padEnd(7)}
        </Text>,
        press(`set-${row.key}-less`, '−', () => act.step(row.key, -1)),
        press(`set-${row.key}-more`, '+', () => act.step(row.key, 1)),
        edit,
      ]
    }
    return [
      <Text key={`set-${row.key}-value`} dimColor={row.shown === ''}>{`${row.shown || '(empty)'} `}</Text>,
      edit || (
        <Text key={`set-${row.key}-cli`} dimColor>
          {`dagents-config set ${row.key}`}
        </Text>
      ),
    ]
  }

  // Under a row: its description while help is shown, and its default with a Reset once it differs.
  const help = (row: ViewRow): RenderChildren =>
    model.isHelpShown && (
      <Box key={`set-${row.key}-help`} paddingLeft={isNative ? undefined : INDENT}>
        <Text size={isNative ? 'footnote' : undefined} dimColor wrap="wrap">
          {row.description}
        </Text>
      </Box>
    )

  const defaultLine = (row: ViewRow): RenderChildren =>
    row.isChanged && (
      <Box key={`set-${row.key}-default`} flexDirection="row" alignItems={isNative ? 'center' : undefined} columnGap={isNative ? 'sm' : 1} paddingLeft={isNative ? undefined : INDENT}>
        <Text key={`set-${row.key}-default-text`} size={isNative ? 'footnote' : undefined} dimColor>
          {row.shownDefault === '' ? 'changed from the default' : `default ${row.shownDefault}`}
        </Text>
        {press(`set-${row.key}-reset`, 'Reset', () => act.reset(row.key))}
      </Box>
    )

  const mark = (row: ViewRow): RenderChildren =>
    row.isChanged && (
      <Box key={`set-${row.key}-mark`}>
        <Text color="yellow" bold>*</Text>
      </Box>
    )

  const drawRow = (row: ViewRow): RenderChildren => (
    <Box key={`set-${row.key}-block`} flexDirection="column">
      {/* Controls that overflow wrap in the value column, not under the label. */}
      <Box key={`set-${row.key}`} flexDirection="row" columnGap={1}>
        <Box key={`set-${row.key}-label`} width={LABEL_WIDTH} flexShrink={0}>
          <Text>{row.label}</Text>
        </Box>
        <Box key={`set-${row.key}-controls`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} flexShrink={1}>
          {model.custom[row.key] ?? control(row)}
          {mark(row)}
        </Box>
      </Box>
      {model.editing === row.key && model.error !== null && (
        <Text key={`set-${row.key}-error`} color="red">{`${' '.repeat(INDENT)}✗ ${model.error}`}</Text>
      )}
      {help(row)}
      {defaultLine(row)}
    </Box>
  )

  // The desktop's own controls: a dropdown for a switch or a choice, an open
  // field for a number or text, a refused entry's reason below its field.
  const nativeControl = (row: ViewRow): RenderChildren => {
    if (Select === undefined || row.lockedBy !== null) return control(row)
    if (row.kind === 'toggle') {
      return (
        <Select
          key={`set-${row.key}-select`}
          options={[
            { value: 'true', label: 'On' },
            { value: 'false', label: 'Off' },
          ]}
          value={String(row.value === true)}
          onSelect={(value: string) => act.set(row.key, value === 'true')}
        />
      )
    }
    if (row.kind === 'choices') {
      return <Select key={`set-${row.key}-select`} options={row.values.map(value => ({ value }))} value={String(row.value)} onSelect={(value: string) => act.set(row.key, value)} />
    }
    const field = Input !== undefined && (
      <Input key={`set-${row.key}-input`} label={row.label} value={String(row.value)} submitLabel="save" onSubmit={(text: string) => act.submit(row.key, text)} />
    )
    if (row.kind === 'stepper') return [field, press(`set-${row.key}-less`, '−', () => act.step(row.key, -1)), press(`set-${row.key}-more`, '+', () => act.step(row.key, 1))]
    return field
  }

  // A desktop row: its label over its description and its control.
  const drawNativeRow = (row: ViewRow): RenderChildren => (
    <Box key={`set-${row.key}-block`} flexDirection="column" gap="xs">
      <Box key={`set-${row.key}-label`} flexDirection="row" columnGap="sm">
        <Text weight="medium">{row.label}</Text>
        {mark(row)}
      </Box>
      {help(row)}
      <Box key={`set-${row.key}-controls`} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap="sm">
        {model.custom[row.key] ?? nativeControl(row)}
      </Box>
      {model.editing === row.key && model.error !== null && (
        <Box key={`set-${row.key}-error`}>
          <Text color="error">{`✗ ${model.error}`}</Text>
        </Box>
      )}
      {defaultLine(row)}
    </Box>
  )

  const changed = model.rows.filter(row => row.isChanged).length
  return (
    <Box flexDirection="column" gap={isNative ? 'md' : undefined}>
      <Text bold>Settings</Text>
      <Box key="settings-tabs" flexDirection="row" flexWrap="wrap" columnGap={isNative ? 'sm' : 1} rowGap={isNative ? 'sm' : undefined}>
        {/* The terminal marks the open tab by more than its color. */}
        {model.tabs.map((tab, index) =>
          press(`settings-tab-${tab}`, tab === model.tab && !isNative ? `▸ ${tab}` : tab, () => act.openTab(tab), { hotkey: index < 9 ? String(index + 1) : undefined, isMain: tab === model.tab, isOff: tab !== model.tab }),
        )}
      </Box>
      {/* Above the rows: a group taller than the pane would push these below its edge. */}
      <Box key="settings-actions" flexDirection="row" flexWrap="wrap" columnGap={isNative ? 'sm' : 1} rowGap={isNative ? 'sm' : undefined}>
        {press('settings-back', 'Back', act.back, { hotkey: 'b' })}
        {press('settings-help', model.isHelpShown ? 'Hide help' : 'Show help', act.toggleHelp, { hotkey: 'i' })}
        {model.isConfirmingReset
          ? [press('settings-reset-confirm', 'Confirm reset', act.resetGroup, { hotkey: 'r', isMain: true }), press('settings-reset-cancel', 'Cancel', act.cancelReset)]
          : changed > 0 && press('settings-reset', 'Reset group', act.askResetGroup, { hotkey: 'r' })}
      </Box>
      <Box
        key={`set-group-${model.tab}`}
        flexDirection="column"
        borderStyle="round"
        borderColor="subtle"
        // Some terminals drop the fill's alpha and draw it solid grey, under which dim text is lost.
        backgroundColor={isNative ? CARD : undefined}
        paddingX={isNative ? 'md' : 1}
        paddingY={isNative ? 'sm' : undefined}
        gap={isNative ? 'md' : model.isHelpShown ? 1 : undefined}
      >
        <Box key="set-group-head" flexDirection="row" alignItems="center" columnGap={isNative ? 'sm' : 1}>
          {isNative ? (
            <Text size="title" weight="semibold" color={ACCENT}>
              {model.tab}
            </Text>
          ) : (
            <Text bold color={ACCENT}>
              {model.tab}
            </Text>
          )}
          {model.hint !== null && [
            <Text key="set-group-hint-dot" dimColor>
              ·
            </Text>,
            <Text key="set-group-hint" dimColor>
              {model.hint}
            </Text>,
          ]}
          <Text key="set-group-changed-dot" dimColor>
            ·
          </Text>
          <Text key="set-group-changed" dimColor>
            {changed === 0 ? 'all defaults' : `${changed} changed`}
          </Text>
        </Box>
        {model.top}
        {model.rows.map(isNative ? drawNativeRow : drawRow)}
      </Box>
      {model.problems.map((problem, index) => (
        <Text key={`set-problem-${index}`} color="yellow">
          ⚠ {problem}
        </Text>
      ))}
      <Text dimColor>
        Saved to ~/.dagents/config.json
        {model.tab === 'Context' ? "; the auto-compact rows save to Claude's settings file" : model.tab === 'Notifications' ? "; the webhook and mention rows are kept in the cockpit's own store" : ''}.
      </Text>
    </Box>
  )
}
