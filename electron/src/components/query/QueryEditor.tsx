import CodeEditor from './CodeEditor'
import { getAllSuggestions, getSuggestions, validate, type Diagnostic } from './queryLanguage'

export interface QueryEditorProps {
  value: string
  onChange: (value: string) => void
  collectionName: string
  fields?: string[]
  onSubmit?: () => void
  diagnostics?: Diagnostic[]
  minHeight?: number
  maxHeight?: number
}

const QueryEditor = ({
  value,
  onChange,
  collectionName,
  fields = [],
  onSubmit,
  diagnostics,
  minHeight = 140,
  maxHeight = 220
}: QueryEditorProps) => (
  <CodeEditor
    value={value}
    onChange={onChange}
    diagnostics={diagnostics}
    onSubmit={onSubmit}
    minHeight={minHeight}
    maxHeight={maxHeight}
    ariaLabel='Query editor'
    suggest={(text, caret) => getSuggestions(text, caret, collectionName, fields)}
    suggestAll={(text, caret) => getAllSuggestions(text, caret, collectionName, fields)}
  />
)

export default QueryEditor
export { validate }
