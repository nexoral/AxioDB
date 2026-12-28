import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type SyntheticEvent } from 'react'
import { tokenize, type Diagnostic, type SuggestionItem, type SuggestionResult, type Token } from './queryLanguage'

const TOKEN_COLORS: Record<Token['type'], string> = {
  key: 'var(--color-brand-700)',
  operator: '#9333ea',
  string: '#15803d',
  number: '#b45309',
  literal: '#0369a1',
  method: '#7c3aed',
  identifier: '#0f766e',
  punctuation: 'var(--color-ink-600)',
  space: 'inherit'
}

const FONT = '13px/20px var(--font-mono)'
const PADDING_Y = 10
const PADDING_X = 12
const GUTTER = 38
const LINE_HEIGHT = 20

const NO_SUGGESTIONS: SuggestionResult = { items: [], replaceFrom: 0, prefix: '' }

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' }
const CLOSERS = new Set([')', ']', '}', '"', "'", '`'])
const QUOTES = new Set(['"', "'", '`'])

function useHighlighted (value: string, diagnostics: Diagnostic[]) {
  return useMemo(
    () =>
      tokenize(value).map((token, index) => {
        const end = token.start + token.value.length
        const diagnostic = diagnostics.find((d) => d.start < end && d.end > token.start)

        return (
          <span
            key={index}
            style={{
              color: TOKEN_COLORS[token.type] ?? TOKEN_COLORS.punctuation,
              textDecoration: diagnostic ? 'underline wavy' : undefined,
              textDecorationColor: diagnostic
                ? diagnostic.severity === 'error' ? 'var(--color-danger-600)' : 'var(--color-warn-500)'
                : undefined,
              textUnderlineOffset: diagnostic ? '3px' : undefined
            }}
          >
            {token.value}
          </span>
        )
      }),
    [value, diagnostics]
  )
}

export interface CodeEditorProps {
  value: string
  onChange: (value: string) => void
  diagnostics?: Diagnostic[]
  onSubmit?: () => void
  suggest?: (text: string, caret: number) => SuggestionResult
  suggestAll?: (text: string, caret: number) => SuggestionResult
  minHeight?: number
  maxHeight?: number
  ariaLabel?: string
}

const CodeEditor = ({
  value,
  onChange,
  diagnostics = [],
  onSubmit,
  suggest,
  suggestAll,
  minHeight = 170,
  maxHeight = 260,
  ariaLabel = 'Code editor'
}: CodeEditorProps) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const highlightRef = useRef<HTMLPreElement>(null)
  const [suggestions, setSuggestions] = useState<SuggestionResult>(NO_SUGGESTIONS)
  const [activeIndex, setActiveIndex] = useState(0)
  const [caret, setCaret] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)

  const highlighted = useHighlighted(value, diagnostics)
  const lineCount = useMemo(() => value.split('\n').length, [value])

  useLayoutEffect(() => {
    if (highlightRef.current) highlightRef.current.scrollTop = scrollTop
  }, [scrollTop])

  useEffect(() => setActiveIndex(0), [suggestions.items])

  const closeSuggestions = () => setSuggestions(NO_SUGGESTIONS)

  const refreshSuggestions = (text: string, position: number) => {
    setSuggestions(suggest ? suggest(text, position) : NO_SUGGESTIONS)
  }

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const next = event.target.value
    const position = event.target.selectionStart
    onChange(next)
    setCaret(position)
    refreshSuggestions(next, position)
  }

  const applySuggestion = (item: SuggestionItem) => {
    const replaceTo = suggestions.replaceTo ?? caret
    const next = value.slice(0, suggestions.replaceFrom) + item.insert + value.slice(replaceTo)
    const caretTarget = suggestions.replaceFrom + (item.caretOffset ?? item.insert.length)

    onChange(next)
    closeSuggestions()

    requestAnimationFrame(() => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.focus()
      textarea.setSelectionRange(caretTarget, caretTarget)
      setCaret(caretTarget)
    })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const target = event.currentTarget
    const open = suggestions.items.length > 0

    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      closeSuggestions()
      return
    }

    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((current) => {
        const next = current + delta
        if (next < 0) return suggestions.items.length - 1
        if (next >= suggestions.items.length) return 0
        return next
      })
      return
    }

    if (open && (event.key === 'Enter' || event.key === 'Tab')) {
      event.preventDefault()
      applySuggestion(suggestions.items[activeIndex])
      return
    }

    if (event.code === 'Space' && (event.ctrlKey || event.metaKey) && suggestAll) {
      event.preventDefault()
      const position = target.selectionStart
      setCaret(position)
      setSuggestions(suggestAll(value, position))
      return
    }

    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      onSubmit?.()
      return
    }

    if (event.key === 'Tab') {
      event.preventDefault()
      const start = target.selectionStart
      const next = value.slice(0, start) + '  ' + value.slice(target.selectionEnd)
      onChange(next)
      requestAnimationFrame(() => textareaRef.current?.setSelectionRange(start + 2, start + 2))
      return
    }

    const start = target.selectionStart
    const end = target.selectionEnd
    const setCaretTo = (from: number, to = from) =>
      requestAnimationFrame(() => textareaRef.current?.setSelectionRange(from, to))

    if (CLOSERS.has(event.key) && start === end && value[start] === event.key) {
      event.preventDefault()
      setCaret(start + 1)
      setCaretTo(start + 1)
      return
    }

    if (Object.prototype.hasOwnProperty.call(PAIRS, event.key)) {
      const close = PAIRS[event.key]

      if (start !== end) {
        event.preventDefault()
        const selected = value.slice(start, end)
        onChange(`${value.slice(0, start)}${event.key}${selected}${close}${value.slice(end)}`)
        setCaretTo(start + 1, end + 1)
        return
      }

      const previous = value[start - 1] ?? ''
      if (QUOTES.has(event.key) && /[A-Za-z0-9_$]/.test(previous)) return

      event.preventDefault()
      onChange(`${value.slice(0, start)}${event.key}${close}${value.slice(start)}`)
      setCaret(start + 1)
      setCaretTo(start + 1)
      return
    }

    if (event.key === 'Backspace' && start === end && start > 0) {
      const before = value[start - 1]
      if (PAIRS[before] && value[start] === PAIRS[before]) {
        event.preventDefault()
        onChange(value.slice(0, start - 1) + value.slice(start + 1))
        setCaret(start - 1)
        setCaretTo(start - 1)
      }
    }
  }

  const handleSelect = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const position = event.currentTarget.selectionStart
    setCaret(position)
    if (suggestions.items.length > 0) refreshSuggestions(value, position)
  }

  const caretLine = value.slice(0, suggestions.replaceFrom).split('\n').length - 1
  const caretColumn =
    suggestions.replaceFrom - (value.lastIndexOf('\n', suggestions.replaceFrom - 1) + 1)
  const popupTop = Math.max(PADDING_Y, PADDING_Y + (caretLine + 1) * LINE_HEIGHT - scrollTop + 4)
  const popupLeft = GUTTER + PADDING_X + caretColumn * 7.22

  const layerStyle = {
    font: FONT,
    padding: `${PADDING_Y}px ${PADDING_X}px`,
    paddingLeft: GUTTER + PADDING_X
  }

  return (
    <div className='min-w-0'>
      <div className='relative rounded-lg border border-ink-300 bg-white transition-shadow focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100'>
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-y-0 left-0 z-10 select-none overflow-hidden rounded-l-lg border-r border-ink-200 bg-ink-100 text-right text-ink-500'
          style={{
            width: GUTTER,
            padding: `${PADDING_Y}px 8px 0 0`,
            font: FONT
          }}
        >
          <div style={{ transform: `translateY(-${scrollTop}px)` }}>
            {Array.from({ length: lineCount }, (_, index) => (
              <div key={index} style={{ height: LINE_HEIGHT }}>{index + 1}</div>
            ))}
          </div>
        </div>

        <pre
          ref={highlightRef}
          aria-hidden='true'
          className='m-0 overflow-hidden whitespace-pre-wrap break-words text-ink-900'
          style={{ ...layerStyle, minHeight, maxHeight }}
        >
          {highlighted}
          {'\n'}
        </pre>

        <textarea
          ref={textareaRef}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onSelect={handleSelect}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          onBlur={closeSuggestions}
          spellCheck={false}
          autoComplete='off'
          autoCorrect='off'
          autoCapitalize='off'
          aria-label={ariaLabel}
          className='absolute inset-0 resize-none overflow-auto whitespace-pre-wrap break-words bg-transparent outline-none'
          style={{ ...layerStyle, color: 'transparent', caretColor: 'var(--color-ink-900)' }}
        />

        {suggestions.items.length > 0 && (
          <div
            className='absolute z-20 w-80 max-w-[calc(100%_-_0.75rem)] overflow-hidden rounded-lg border border-ink-200 bg-white shadow-float'
            style={{
              top: popupTop,
              left: `clamp(6px, ${popupLeft}px, calc(100% - 20rem - 6px))`
            }}
          >
            <ul className='max-h-48 overflow-y-auto py-1'>
              {suggestions.items.map((item, index) => (
                <li key={item.label}>
                  <button
                    type='button'
                    onMouseDown={(event) => {
                      event.preventDefault()
                      applySuggestion(item)
                    }}
                    onMouseEnter={() => setActiveIndex(index)}
                    className={`flex w-full items-baseline gap-2 px-3 py-1.5 text-left font-mono text-[13px] transition-colors ${
                      index === activeIndex ? 'bg-brand-50 text-brand-800' : 'text-ink-800'
                    }`}
                  >
                    <span className='truncate font-medium'>{item.label}</span>
                    <span className='truncate text-xs text-ink-500'>
                      {item.detail}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {diagnostics.length > 0 && (
        <ul className='mt-2 space-y-1'>
          {diagnostics.map((diagnostic, index) => (
            <li
              key={index}
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-[13px] ${
                diagnostic.severity === 'error'
                  ? 'border-danger-200 bg-danger-50 text-danger-700'
                  : 'border-warn-200 bg-warn-50 text-warn-700'
              }`}
            >
              <span className='mt-px font-semibold' aria-hidden='true'>
                {diagnostic.severity === 'error' ? '✕' : '!'}
              </span>
              <span className='min-w-0 break-words leading-relaxed'>{diagnostic.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default CodeEditor
