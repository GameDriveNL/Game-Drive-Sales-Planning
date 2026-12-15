'use client'

import { useState, useCallback, useMemo } from 'react'
import { format, parse, isValid } from 'date-fns'
import { Platform, Product, Game, Client, Sale } from '@/lib/types'
import { isDenied, stageFromText, stageLabel, type ImportedStage } from '@/lib/sale-stage'
import styles from './ImportSalesModal.module.css'

interface ImportSalesModalProps {
  isOpen: boolean
  onClose: () => void
  products: (Product & { game: Game & { client: Client } })[]
  platforms: Platform[]
  existingSales: Sale[]
  onImport: (sales: Omit<Sale, 'id' | 'created_at'>[]) => Promise<void>
  // New props for client scoping and product creation
  clients: Client[]
  games: (Game & { client: Client })[]
  onProductCreate?: (product: Omit<Product, 'id' | 'created_at'>) => Promise<Product | undefined>
  onGameCreate?: (game: Omit<Game, 'id' | 'created_at'>) => Promise<(Game & { client: Client }) | undefined>
  onPlatformCreate?: (platform: { name: string }) => Promise<Platform | undefined>
}

interface ParsedRow {
  rowIndex: number
  raw: Record<string, string>
  // Mapped values
  productId?: string
  platformId?: string
  startDate?: string
  endDate?: string
  discountPercentage?: number
  saleName?: string
  saleType?: 'custom' | 'seasonal' | 'festival' | 'special'
  stage: ImportedStage
  notes?: string
  // Validation
  errors: string[]
  warnings: string[]
  isValid: boolean
  // Track missing names for creation
  missingProductName?: string
  missingPlatformName?: string
}

// Track products to create
interface ProductToCreate {
  name: string
  gameId: string
  gameName: string
  rowCount: number // How many rows reference this product
}

// Track platforms to create
interface PlatformToCreate {
  name: string
  rowCount: number
}

interface ColumnMapping {
  product: string
  platform: string
  startDate: string
  endDate: string
  discount: string
  saleName: string
  saleType: string
  status: string
  notes: string
}

const DEFAULT_MAPPING: ColumnMapping = {
  product: '',
  platform: '',
  startDate: '',
  endDate: '',
  discount: '',
  saleName: '',
  saleType: '',
  status: '',
  notes: ''
}

// Date format preference — applies consistently to ALL dates in the import
type DateFormatPreference = 'eu' | 'us' | 'iso'

// Import format presets for common platforms
type ImportPreset = 'auto' | 'microsoft' | 'steam' | 'generic'

interface FormatPreset {
  name: string
  description: string
  platformHint?: string // Auto-fill platform if detected
  columnPatterns: {
    product: string[]
    platform: string[]
    startDate: string[]
    endDate: string[]
    discount: string[]
    saleName: string[]
    status: string[]
    notes: string[]
  }
}

const FORMAT_PRESETS: Record<Exclude<ImportPreset, 'auto'>, FormatPreset> = {
  microsoft: {
    name: 'Microsoft Store',
    description: 'Xbox / Windows Store Partner Center exports',
    platformHint: 'Microsoft',
    columnPatterns: {
      product: ['product', 'productname', 'title', 'game title', 'product title', 'name', 'big id'],
      platform: ['market', 'storefront', 'platform'],
      startDate: ['start date', 'startdate', 'promo start', 'promotion start', 'start'],
      endDate: ['end date', 'enddate', 'promo end', 'promotion end', 'end'],
      discount: ['discount', 'discount %', 'percentage', 'sale price', 'percent off'],
      saleName: ['promo name', 'promotion', 'campaign', 'sale name', 'promotion name'],
      status: ['status', 'stage'],
      notes: ['notes', 'comments', 'description']
    }
  },
  steam: {
    name: 'Steam',
    description: 'Steam partner exports',
    platformHint: 'Steam',
    columnPatterns: {
      product: ['app name', 'appname', 'product', 'game', 'title'],
      platform: ['platform', 'store'],
      startDate: ['start date', 'start', 'begin date'],
      endDate: ['end date', 'end', 'finish date'],
      discount: ['discount', 'discount %', 'percent'],
      saleName: ['sale', 'event', 'campaign', 'promo'],
      status: ['status', 'stage'],
      notes: ['notes', 'description']
    }
  },
  generic: {
    name: 'Generic CSV',
    description: 'Standard format with flexible column names',
    columnPatterns: {
      product: ['product', 'game', 'title', 'name', 'product name', 'game name'],
      platform: ['platform', 'store', 'storefront'],
      startDate: ['start', 'begin', 'from', 'start date'],
      endDate: ['end', 'finish', 'to', 'until', 'end date'],
      discount: ['discount', 'percent', '%', 'off'],
      saleName: ['sale name', 'sale', 'campaign', 'event'],
      status: ['status', 'stage'],
      notes: ['notes', 'comment', 'comments', 'description']
    }
  }
}

interface ParsedDateResult {
  date: Date | null
  warning?: string
  detectedFormat?: string
}

function parseDate(value: string, dateFormat: DateFormatPreference = 'eu'): Date | null {
  const result = parseDateWithWarning(value, dateFormat)
  return result.date
}

function parseDateWithWarning(value: string, dateFormat: DateFormatPreference = 'eu'): ParsedDateResult {
  if (!value) return { date: null }

  const trimmed = value.trim()

  // Check for ISO format first (unambiguous: yyyy-MM-dd or yyyy/MM/dd)
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (isoMatch) {
    const [, year, month, day] = isoMatch
    const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day))
    if (isValid(date)) {
      return { date, detectedFormat: 'ISO' }
    }
  }

  // For dd/MM/yyyy or MM/dd/yyyy formats, use the user's selected format consistently
  const slashMatch = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (slashMatch) {
    const [, first, second, year] = slashMatch
    const firstNum = parseInt(first)
    const secondNum = parseInt(second)
    const yearNum = parseInt(year)

    if (dateFormat === 'eu') {
      // EU: first = day, second = month
      const date = new Date(yearNum, secondNum - 1, firstNum)
      if (isValid(date) && date.getMonth() === secondNum - 1 && date.getDate() === firstNum) {
        return { date, detectedFormat: 'EU (dd/MM/yyyy)' }
      }
    } else if (dateFormat === 'us') {
      // US: first = month, second = day
      const date = new Date(yearNum, firstNum - 1, secondNum)
      if (isValid(date) && date.getMonth() === firstNum - 1 && date.getDate() === secondNum) {
        return { date, detectedFormat: 'US (MM/dd/yyyy)' }
      }
    }

    // If the selected format didn't work (e.g. day 31 in month with 30 days),
    // try the other format as fallback
    if (dateFormat === 'eu') {
      const usDate = new Date(yearNum, firstNum - 1, secondNum)
      if (isValid(usDate) && usDate.getMonth() === firstNum - 1 && usDate.getDate() === secondNum) {
        return {
          date: usDate,
          detectedFormat: 'US (MM/dd/yyyy)',
          warning: `Date "${trimmed}" could not be parsed as EU format, interpreted as US (MM/DD/YYYY) instead.`
        }
      }
    } else if (dateFormat === 'us') {
      const euDate = new Date(yearNum, secondNum - 1, firstNum)
      if (isValid(euDate) && euDate.getMonth() === secondNum - 1 && euDate.getDate() === firstNum) {
        return {
          date: euDate,
          detectedFormat: 'EU (dd/MM/yyyy)',
          warning: `Date "${trimmed}" could not be parsed as US format, interpreted as EU (DD/MM/YYYY) instead.`
        }
      }
    }
  }

  // Fallback: try date-fns parse with format-appropriate order
  const formatsToTry = dateFormat === 'us'
    ? ['MM/dd/yyyy', 'M/d/yyyy', 'MM-dd-yyyy', 'dd/MM/yyyy', 'd/M/yyyy', 'dd-MM-yyyy', 'dd.MM.yyyy']
    : ['dd/MM/yyyy', 'd/M/yyyy', 'dd-MM-yyyy', 'dd.MM.yyyy', 'MM/dd/yyyy', 'M/d/yyyy', 'MM-dd-yyyy']

  for (const fmt of formatsToTry) {
    try {
      const parsed = parse(trimmed, fmt, new Date())
      if (isValid(parsed)) {
        return { date: parsed, detectedFormat: fmt }
      }
    } catch {
      continue
    }
  }

  return { date: null }
}

function parseCSV(text: string): { headers: string[], rows: Record<string, string>[] } {
  const lines = text.split(/\r?\n/).filter(line => line.trim())
  if (lines.length === 0) return { headers: [], rows: [] }
  
  // Simple CSV parsing (handles basic cases, not complex quoted fields)
  const parseRow = (line: string): string[] => {
    const result: string[] = []
    let current = ''
    let inQuotes = false
    
    for (let i = 0; i < line.length; i++) {
      const char = line[i]
      
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"'
          i++
        } else {
          inQuotes = !inQuotes
        }
      } else if ((char === ',' || char === '\t' || char === ';') && !inQuotes) {
        result.push(current.trim())
        current = ''
      } else {
        current += char
      }
    }
    result.push(current.trim())
    return result
  }
  
  const headers = parseRow(lines[0])
  const rows: Record<string, string>[] = []
  
  for (let i = 1; i < lines.length; i++) {
    const values = parseRow(lines[i])
    const row: Record<string, string> = {}
    headers.forEach((header, idx) => {
      row[header] = values[idx] || ''
    })
    rows.push(row)
  }
  
  return { headers, rows }
}

export default function ImportSalesModal({
  isOpen,
  onClose,
  products,
  platforms,
  existingSales,
  onImport,
  clients,
  games,
  onProductCreate,
  onGameCreate,
  onPlatformCreate
}: ImportSalesModalProps) {
  const [file, setFile] = useState<File | null>(null)
  const [headers, setHeaders] = useState<string[]>([])
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([])
  const [mapping, setMapping] = useState<ColumnMapping>(DEFAULT_MAPPING)
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([])
  const [isImporting, setIsImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [step, setStep] = useState<'upload' | 'mapping' | 'preview'>('upload')
  const [isDragActive, setIsDragActive] = useState(false)

  // New: Import preset and append mode
  const [importPreset, setImportPreset] = useState<ImportPreset>('auto')
  const [skipDuplicates, setSkipDuplicates] = useState(true) // Append mode: skip duplicates by default
  const [detectedPreset, setDetectedPreset] = useState<ImportPreset | null>(null)
  const [dateFormat, setDateFormat] = useState<DateFormatPreference>('eu') // EU default for European clients

  // Client scoping and product creation
  const [selectedClientId, setSelectedClientId] = useState<string>('')
  const [productsToCreate, setProductsToCreate] = useState<Map<string, ProductToCreate>>(new Map())
  const [selectedProductsToCreate, setSelectedProductsToCreate] = useState<Set<string>>(new Set())
  const [isCreatingProducts, setIsCreatingProducts] = useState(false)
  const [createdProductIds, setCreatedProductIds] = useState<Map<string, string>>(new Map()) // productName -> productId

  // Platform creation
  const [platformsToCreate, setPlatformsToCreate] = useState<Map<string, PlatformToCreate>>(new Map())
  const [selectedPlatformsToCreate, setSelectedPlatformsToCreate] = useState<Set<string>>(new Set())
  const [isCreatingPlatforms, setIsCreatingPlatforms] = useState(false)
  const [createdPlatformIds, setCreatedPlatformIds] = useState<Map<string, string>>(new Map()) // platformName -> platformId

  // Filter products by selected client
  const filteredProducts = useMemo(() => {
    if (!selectedClientId) return products
    return products.filter(p => p.game?.client_id === selectedClientId)
  }, [products, selectedClientId])

  // Filter games by selected client
  const filteredGames = useMemo(() => {
    if (!selectedClientId) return games
    return games.filter(g => g.client_id === selectedClientId)
  }, [games, selectedClientId])

  // Create lookup maps for matching (scoped to selected client if set)
  const productLookup = useMemo(() => {
    const map = new Map<string, string>()
    // Also include created products from this session
    createdProductIds.forEach((productId, productName) => {
      map.set(productName.toLowerCase(), productId)
    })
    // Weakest first, so a later line wins: the bare game name means the base
    // game, then aliases, then a product's own name always beats both.
    const isBase = (p: (typeof filteredProducts)[number]) => String((p as { product_type?: string }).product_type || '').toLowerCase() === 'base'
    filteredProducts.forEach(p => {
      if (!p.game) return
      const key = p.game.name.toLowerCase()
      if (isBase(p) || !map.has(key)) map.set(key, p.id)
    })
    filteredProducts.forEach(p => {
      if (p.game) map.set(`${p.game.name} - ${p.name}`.toLowerCase(), p.id)
      p.product_aliases?.forEach(alias => {
        if (alias.trim()) map.set(alias.trim().toLowerCase(), p.id)
      })
    })
    filteredProducts.forEach(p => {
      map.set(p.name.toLowerCase(), p.id)
      map.set(p.id.toLowerCase(), p.id)
      if (p.steam_product_id) map.set(p.steam_product_id.toLowerCase(), p.id)
    })
    return map
  }, [filteredProducts, createdProductIds])

  const platformLookup = useMemo(() => {
    const map = new Map<string, string>()
    // Include platforms created during this import session
    createdPlatformIds.forEach((platformId, platformName) => {
      map.set(platformName.toLowerCase(), platformId)
    })
    platforms.forEach(p => {
      const name = p.name.toLowerCase()
      map.set(name, p.id)
      map.set(p.id.toLowerCase(), p.id)

      // Add normalized variants for better matching
      // "Nintendo - EU" → "nintendo - eu", "nintendo-eu", "nintendo eu", "nintendoeu"
      const normalizedNoSpaceHyphen = name.replace(/\s*-\s*/g, '-') // "nintendo-eu"
      const normalizedSpaceOnly = name.replace(/\s*-\s*/g, ' ') // "nintendo eu"
      const normalizedNoSeparator = name.replace(/[\s-]+/g, '') // "nintendoeu"
      // Strip all non-alphanumeric: "ps-siea (na)" → "pssieana"
      const strippedAlpha = name.replace(/[^a-z0-9]/g, '')

      if (normalizedNoSpaceHyphen !== name) map.set(normalizedNoSpaceHyphen, p.id)
      if (normalizedSpaceOnly !== name) map.set(normalizedSpaceOnly, p.id)
      if (normalizedNoSeparator !== name) map.set(normalizedNoSeparator, p.id)
      if (strippedAlpha !== name && strippedAlpha !== normalizedNoSeparator) map.set(strippedAlpha, p.id)
    })
    return map
  }, [platforms, createdPlatformIds])

  // Helper to normalize platform value for matching
  const normalizePlatformValue = useCallback((value: string): string[] => {
    const lower = value.toLowerCase().trim()
    // Return multiple variants to try matching
    return [
      lower,
      lower.replace(/\s*-\s*/g, '-'), // "nintendo - eu" → "nintendo-eu"
      lower.replace(/\s*-\s*/g, ' '), // "nintendo - eu" → "nintendo eu"
      lower.replace(/[\s-]+/g, ''), // "nintendo - eu" → "nintendoeu"
      lower.replace(/[^a-z0-9]/g, ''), // "ps-siea (na)" → "pssieana"
    ]
  }, [])

  // Auto-detect import format based on CSV headers
  const detectPreset = useCallback((csvHeaders: string[]): ImportPreset => {
    const lowerHeaders = csvHeaders.map(h => h.toLowerCase().trim())

    // Check for Microsoft Store specific patterns
    const microsoftIndicators = ['big id', 'market', 'promo start', 'promo end', 'promotion start', 'promotion end', 'xbox', 'ms store']
    const hasMicrosoftHeaders = microsoftIndicators.some(ind =>
      lowerHeaders.some(h => h.includes(ind))
    )
    if (hasMicrosoftHeaders) return 'microsoft'

    // Check for Steam specific patterns
    const steamIndicators = ['app name', 'appname', 'appid', 'steam', 'app id']
    const hasSteamHeaders = steamIndicators.some(ind =>
      lowerHeaders.some(h => h.includes(ind))
    )
    if (hasSteamHeaders) return 'steam'

    return 'generic'
  }, [])

  // Apply preset column mapping
  const applyPresetMapping = useCallback((preset: ImportPreset, csvHeaders: string[]): ColumnMapping => {
    const presetConfig = preset === 'auto' ? FORMAT_PRESETS.generic : FORMAT_PRESETS[preset]
    const lowerHeaders = csvHeaders.map(h => h.toLowerCase().trim())
    const newMapping = { ...DEFAULT_MAPPING }

    const findColumn = (patterns: string[]): string => {
      for (const pattern of patterns) {
        const idx = lowerHeaders.findIndex(h => h.includes(pattern) || h === pattern)
        if (idx >= 0) return csvHeaders[idx]
      }
      return ''
    }

    newMapping.product = findColumn(presetConfig.columnPatterns.product)
    newMapping.platform = findColumn(presetConfig.columnPatterns.platform)
    newMapping.startDate = findColumn(presetConfig.columnPatterns.startDate)
    newMapping.endDate = findColumn(presetConfig.columnPatterns.endDate)
    newMapping.discount = findColumn(presetConfig.columnPatterns.discount)
    newMapping.saleName = findColumn(presetConfig.columnPatterns.saleName)
    newMapping.status = findColumn(presetConfig.columnPatterns.status)
    newMapping.notes = findColumn(presetConfig.columnPatterns.notes)

    return newMapping
  }, [])

  // Shared file processing logic
  const processFile = useCallback(async (selectedFile: File) => {
    setFile(selectedFile)
    setImportError(null)

    try {
      const text = await selectedFile.text()
      const { headers: parsedHeaders, rows } = parseCSV(text)

      if (parsedHeaders.length === 0) {
        setImportError('Could not parse file. Please ensure it is a valid CSV.')
        return
      }

      setHeaders(parsedHeaders)
      setRawRows(rows)

      // Auto-detect format preset based on headers
      const detected = detectPreset(parsedHeaders)
      setDetectedPreset(detected)

      // Apply the detected or user-selected preset
      const presetToUse = importPreset === 'auto' ? detected : importPreset
      const autoMapping = applyPresetMapping(presetToUse, parsedHeaders)

      setMapping(autoMapping)
      setStep('mapping')

    } catch (err) {
      console.error('Error parsing file:', err)
      setImportError('Failed to read file. Please ensure it is a valid CSV file.')
    }
  }, [detectPreset, applyPresetMapping, importPreset])

  // Handle file input change
  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    if (selectedFile) {
      processFile(selectedFile)
    }
  }, [processFile])

  // Drag and drop handlers
  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragActive(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // Only deactivate if leaving the dropzone entirely
    if (e.currentTarget.contains(e.relatedTarget as Node)) return
    setIsDragActive(false)
  }, [])

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragActive(false)

    const droppedFile = e.dataTransfer.files?.[0]
    if (droppedFile) {
      // Validate file type
      const validTypes = ['.csv', '.tsv', '.txt']
      const fileName = droppedFile.name.toLowerCase()
      const isValidType = validTypes.some(ext => fileName.endsWith(ext))

      if (!isValidType) {
        setImportError('Please drop a CSV, TSV, or TXT file.')
        return
      }

      processFile(droppedFile)
    }
  }, [processFile])

  const handleMappingChange = useCallback((field: keyof ColumnMapping, value: string) => {
    setMapping(prev => ({ ...prev, [field]: value }))
  }, [])

  // Detect rows that are empty or just section headers/month separators
  // (e.g. "JANUARY", "PREVIOUS COOLDOWNS", blank rows between data sections)
  const isJunkRow = useCallback((row: Record<string, string>): boolean => {
    const allValues = Object.values(row).map(v => (v || '').trim()).filter(Boolean)

    // Completely empty row
    if (allValues.length === 0) return true

    const productValue = mapping.product ? (row[mapping.product] || '').trim() : ''
    const platformValue = mapping.platform ? (row[mapping.platform] || '').trim() : ''

    // No product AND no platform → this is a separator/header row, not data
    // (e.g. row with just "JANUARY" or "PREVIOUS COOLDOWNS" in the date column)
    if (!productValue && !platformValue) return true

    // Only 1 non-empty cell in the entire row → section header (month name, label, etc.)
    if (allValues.length === 1) return true

    return false
  }, [mapping])

  const processRows = useCallback(() => {
    const missingProducts = new Map<string, ProductToCreate>()
    const missingPlatforms = new Map<string, PlatformToCreate>()

    // Filter out empty/separator rows before validation
    const dataRows = rawRows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => !isJunkRow(row))

    const processed: ParsedRow[] = dataRows.map(({ row, idx }) => {
      const errors: string[] = []
      const warnings: string[] = []
      let missingProductName: string | undefined
      let missingPlatformName: string | undefined

      // Extract values based on mapping
      const productValue = mapping.product ? row[mapping.product] : ''
      const platformValue = mapping.platform ? row[mapping.platform] : ''
      const startDateValue = mapping.startDate ? row[mapping.startDate] : ''
      const endDateValue = mapping.endDate ? row[mapping.endDate] : ''
      const discountValue = mapping.discount ? row[mapping.discount] : ''
      const saleNameValue = mapping.saleName ? row[mapping.saleName] : ''
      const notesValue = mapping.notes ? row[mapping.notes] : ''
      const statusValue = mapping.status ? (row[mapping.status] || '').trim() : ''

      // Match product
      let productId: string | undefined
      if (productValue) {
        productId = productLookup.get(productValue.toLowerCase())
        if (!productId) {
          errors.push(`Product "${productValue}" not found`)
          missingProductName = productValue.trim()

          // Track missing product for potential creation (only if client is selected)
          if (selectedClientId && missingProductName) {
            const key = missingProductName.toLowerCase()
            const existing = missingProducts.get(key)
            if (existing) {
              existing.rowCount++
            } else {
              // Try to find a matching game for this product
              const defaultGame = filteredGames.length === 1 ? filteredGames[0] : undefined
              missingProducts.set(key, {
                name: missingProductName,
                gameId: defaultGame?.id || '',
                gameName: defaultGame?.name || '',
                rowCount: 1
              })
            }
          }
        }
      } else {
        errors.push('Product is required')
      }
      
      // Match platform (with normalized hyphen/space handling)
      let platformId: string | undefined
      if (platformValue) {
        // Try multiple normalized variants
        const variants = normalizePlatformValue(platformValue)
        for (const variant of variants) {
          platformId = platformLookup.get(variant)
          if (platformId) break
        }
        if (!platformId) {
          errors.push(`Platform "${platformValue}" not found. Available platforms: ${platforms.map(p => p.name).join(', ')}`)
          missingPlatformName = platformValue.trim()

          // Track missing platform for potential creation
          const key = platformValue.trim().toLowerCase()
          const existing = missingPlatforms.get(key)
          if (existing) {
            existing.rowCount++
          } else {
            missingPlatforms.set(key, {
              name: platformValue.trim(),
              rowCount: 1
            })
          }
        }
      } else {
        errors.push('Platform is required')
      }
      
      // Parse dates using the user-selected format
      let startDate: string | undefined
      let endDate: string | undefined

      if (startDateValue) {
        const result = parseDateWithWarning(startDateValue, dateFormat)
        if (result.date) {
          startDate = format(result.date, 'yyyy-MM-dd')
          if (result.warning) {
            warnings.push(result.warning)
          }
        } else {
          errors.push(`Could not parse start date: "${startDateValue}"`)
        }
      } else {
        errors.push('Start date is required')
      }

      if (endDateValue) {
        const result = parseDateWithWarning(endDateValue, dateFormat)
        if (result.date) {
          endDate = format(result.date, 'yyyy-MM-dd')
          if (result.warning) {
            warnings.push(result.warning)
          }
        } else {
          errors.push(`Could not parse end date: "${endDateValue}"`)
        }
      } else {
        errors.push('End date is required')
      }
      
      // Validate date range
      if (startDate && endDate && startDate > endDate) {
        errors.push('Start date must be before end date')
      }

      // Warn about unusually long durations (possible date format issue)
      if (startDate && endDate && startDate <= endDate) {
        const start = new Date(startDate)
        const end = new Date(endDate)
        const durationDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
        if (durationDays > 90) {
          warnings.push(`Sale duration is ${durationDays} days. If this seems wrong, the date format may have been misinterpreted.`)
        }
      }
      
      // Parse discount
      let discountPercentage: number | undefined
      if (discountValue) {
        const numValue = parseFloat(discountValue.replace(/[^0-9.-]/g, ''))
        if (!isNaN(numValue)) {
          discountPercentage = numValue > 1 ? numValue : numValue * 100 // Handle 0.5 vs 50
        } else {
          warnings.push(`Could not parse discount: "${discountValue}"`)
        }
      }
      
      // Stage from the Status column. Without one, past rows are history and future rows are drafts.
      let stage = statusValue ? stageFromText(statusValue) : null
      if (!stage) {
        const past = !!endDate && endDate < format(new Date(), 'yyyy-MM-dd')
        stage = { status: past && !statusValue ? 'ended' : 'planned', is_submitted: false, is_confirmed: false, submission_status: 'draft' }
        if (statusValue) warnings.push(`Status "${statusValue}" not recognised, this row will be imported as Drafted`)
      }

      // Check for duplicates in existing sales. A denied sale and a resubmission on the same dates are two sales.
      let isDuplicate = false
      if (productId && platformId && startDate && endDate) {
        isDuplicate = existingSales.some(s =>
          isDenied(s) === isDenied(stage!) &&
          s.product_id === productId &&
          s.platform_id === platformId &&
          s.start_date === startDate &&
          s.end_date === endDate
        )
        if (isDuplicate) {
          if (skipDuplicates) {
            errors.push('Duplicate - sale with same product/platform/dates already exists (skipping)')
          } else {
            warnings.push('Possible duplicate - sale with same product/platform/dates exists')
          }
        }
      }
      
      return {
        rowIndex: idx + 2, // +2 for 1-indexed and header row
        raw: row,
        productId,
        platformId,
        startDate,
        endDate,
        discountPercentage,
        saleName: saleNameValue || undefined,
        saleType: 'custom' as const,
        stage,
        notes: notesValue || undefined,
        errors,
        warnings,
        isValid: errors.length === 0,
        missingProductName,
        missingPlatformName
      }
    })

    setParsedRows(processed)
    setProductsToCreate(missingProducts)
    // Auto-select all missing products for creation if onProductCreate is available
    if (onProductCreate && missingProducts.size > 0) {
      setSelectedProductsToCreate(new Set(missingProducts.keys()))
    }
    setPlatformsToCreate(missingPlatforms)
    // Auto-select all missing platforms for creation if onPlatformCreate is available
    if (onPlatformCreate && missingPlatforms.size > 0) {
      setSelectedPlatformsToCreate(new Set(missingPlatforms.keys()))
    }
    setStep('preview')
  }, [rawRows, mapping, productLookup, platformLookup, existingSales, skipDuplicates, normalizePlatformValue, platforms, selectedClientId, filteredGames, onProductCreate, onPlatformCreate, isJunkRow, dateFormat])

  const validRows = useMemo(() => parsedRows.filter(r => r.isValid), [parsedRows])
  const invalidRows = useMemo(() => parsedRows.filter(r => !r.isValid), [parsedRows])
  const warningRows = useMemo(() => parsedRows.filter(r => r.warnings.length > 0), [parsedRows])

  const handleImport = useCallback(async () => {
    if (validRows.length === 0) return
    
    setIsImporting(true)
    setImportError(null)
    
    try {
      const salesToCreate = validRows.map(row => ({
        product_id: row.productId!,
        platform_id: row.platformId!,
        start_date: row.startDate!,
        end_date: row.endDate!,
        discount_percentage: row.discountPercentage,
        sale_name: row.saleName,
        sale_type: row.saleType || 'custom' as const,
        ...row.stage,
        notes: row.notes,
        // For a denied sale the notes are the reason, shown with the crossed out sale
        comment: isDenied(row.stage) ? row.notes : undefined
      }))
      
      await onImport(salesToCreate)
      onClose()
    } catch (err) {
      console.error('Import error:', err)
      setImportError(err instanceof Error ? err.message : 'Failed to import sales')
    } finally {
      setIsImporting(false)
    }
  }, [validRows, onImport, onClose])

  const handleBack = useCallback(() => {
    if (step === 'preview') setStep('mapping')
    else if (step === 'mapping') {
      setStep('upload')
      setFile(null)
      setHeaders([])
      setRawRows([])
      setMapping(DEFAULT_MAPPING)
      setParsedRows([])
      setProductsToCreate(new Map())
      setSelectedProductsToCreate(new Set())
      setCreatedProductIds(new Map())
      setPlatformsToCreate(new Map())
      setSelectedPlatformsToCreate(new Set())
      setCreatedPlatformIds(new Map())
    }
  }, [step])

  // Handle updating game assignment for a product to create
  const handleProductGameChange = useCallback((productKey: string, gameId: string) => {
    setProductsToCreate(prev => {
      const newMap = new Map(prev)
      const product = newMap.get(productKey)
      if (product) {
        const game = filteredGames.find(g => g.id === gameId)
        newMap.set(productKey, {
          ...product,
          gameId,
          gameName: game?.name || ''
        })
      }
      return newMap
    })
  }, [filteredGames])

  // Toggle product selection for creation
  const toggleProductSelection = useCallback((productKey: string) => {
    setSelectedProductsToCreate(prev => {
      const newSet = new Set(prev)
      if (newSet.has(productKey)) {
        newSet.delete(productKey)
      } else {
        newSet.add(productKey)
      }
      return newSet
    })
  }, [])

  // Reprocess rows when new products are created
  const reprocessRowsWithNewProducts = useCallback((newProductIds: Map<string, string>) => {
    setParsedRows(currentRows => {
      if (newProductIds.size === 0 || currentRows.length === 0) return currentRows

      return currentRows.map(row => {
        if (row.missingProductName && !row.productId) {
          const productId = newProductIds.get(row.missingProductName.toLowerCase())
          if (productId) {
            // Product was created, update this row
            const newErrors = row.errors.filter(e => !e.includes('not found'))
            return {
              ...row,
              productId,
              errors: newErrors,
              isValid: newErrors.length === 0
            }
          }
        }
        return row
      })
    })
  }, [])

  // Create selected products and reprocess rows
  const handleCreateProducts = useCallback(async () => {
    if (!onProductCreate || selectedProductsToCreate.size === 0) return

    setIsCreatingProducts(true)
    setImportError(null)

    try {
      const newCreatedIds = new Map(createdProductIds)
      const selectedKeys = Array.from(selectedProductsToCreate)

      for (const productKey of selectedKeys) {
        const productInfo = productsToCreate.get(productKey)
        if (!productInfo || !productInfo.gameId) {
          setImportError(`Please select a game for "${productInfo?.name || productKey}"`)
          setIsCreatingProducts(false)
          return
        }

        const created = await onProductCreate({
          game_id: productInfo.gameId,
          name: productInfo.name,
          product_type: 'base' // Default to base product
        })

        if (created) {
          newCreatedIds.set(productInfo.name.toLowerCase(), created.id)
        }
      }

      setCreatedProductIds(newCreatedIds)
      setSelectedProductsToCreate(new Set())
      setProductsToCreate(new Map())

      // Reprocess rows with the newly created products immediately
      reprocessRowsWithNewProducts(newCreatedIds)
    } catch (err) {
      console.error('Error creating products:', err)
      setImportError(err instanceof Error ? err.message : 'Failed to create products')
    } finally {
      setIsCreatingProducts(false)
    }
  }, [onProductCreate, selectedProductsToCreate, productsToCreate, createdProductIds, reprocessRowsWithNewProducts])

  // Reprocess rows after platforms are created (mirrors reprocessRowsWithNewProducts)
  const reprocessRowsWithNewPlatforms = useCallback((newPlatformIds: Map<string, string>) => {
    setParsedRows(currentRows => {
      if (newPlatformIds.size === 0 || currentRows.length === 0) return currentRows

      return currentRows.map(row => {
        if (row.missingPlatformName && !row.platformId) {
          const platformId = newPlatformIds.get(row.missingPlatformName.toLowerCase())
          if (platformId) {
            // Platform was created, update this row
            const newErrors = row.errors.filter(e => !e.includes('not found') || !e.includes('Platform'))
            return {
              ...row,
              platformId,
              errors: newErrors,
              isValid: newErrors.length === 0
            }
          }
        }
        return row
      })
    })
  }, [])

  // Create selected platforms and reprocess rows
  const handleCreatePlatforms = useCallback(async () => {
    if (!onPlatformCreate || selectedPlatformsToCreate.size === 0) return

    setIsCreatingPlatforms(true)
    setImportError(null)

    try {
      const newCreatedIds = new Map(createdPlatformIds)
      const selectedKeys = Array.from(selectedPlatformsToCreate)

      for (const platformKey of selectedKeys) {
        const platformInfo = platformsToCreate.get(platformKey)
        if (!platformInfo) continue

        const created = await onPlatformCreate({ name: platformInfo.name })

        if (created) {
          newCreatedIds.set(platformInfo.name.toLowerCase(), created.id)
        }
      }

      setCreatedPlatformIds(newCreatedIds)
      setSelectedPlatformsToCreate(new Set())
      setPlatformsToCreate(new Map())

      // Reprocess rows with the newly created platforms immediately
      reprocessRowsWithNewPlatforms(newCreatedIds)
    } catch (err) {
      console.error('Error creating platforms:', err)
      setImportError(err instanceof Error ? err.message : 'Failed to create platforms')
    } finally {
      setIsCreatingPlatforms(false)
    }
  }, [onPlatformCreate, selectedPlatformsToCreate, platformsToCreate, createdPlatformIds, reprocessRowsWithNewPlatforms])

  const togglePlatformSelection = useCallback((key: string) => {
    setSelectedPlatformsToCreate(prev => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }, [])

  if (!isOpen) return null

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.header}>
          <h2>Import Historical Sales</h2>
          <button className={styles.closeBtn} onClick={onClose}>×</button>
        </div>

        {/* Progress indicator */}
        <div className={styles.progress}>
          <div className={`${styles.progressStep} ${step === 'upload' ? styles.active : ''} ${step !== 'upload' ? styles.completed : ''}`}>
            <span className={styles.stepNumber}>1</span>
            <span className={styles.stepLabel}>Upload</span>
          </div>
          <div className={styles.progressLine} />
          <div className={`${styles.progressStep} ${step === 'mapping' ? styles.active : ''} ${step === 'preview' ? styles.completed : ''}`}>
            <span className={styles.stepNumber}>2</span>
            <span className={styles.stepLabel}>Map Columns</span>
          </div>
          <div className={styles.progressLine} />
          <div className={`${styles.progressStep} ${step === 'preview' ? styles.active : ''}`}>
            <span className={styles.stepNumber}>3</span>
            <span className={styles.stepLabel}>Preview & Import</span>
          </div>
        </div>

        <div className={styles.content}>
          {importError && (
            <div className={styles.error}>
              {importError}
            </div>
          )}

          {/* Step 1: Upload */}
          {step === 'upload' && (
            <div className={styles.uploadStep}>
              {/* Import Options */}
              <div className={styles.importOptions}>
                {/* Client Selection */}
                <div className={styles.optionGroup}>
                  <label className={styles.optionLabel}>Import for Client <span className={styles.required}>*</span></label>
                  <select
                    value={selectedClientId}
                    onChange={(e) => setSelectedClientId(e.target.value)}
                    className={styles.presetSelect}
                  >
                    <option value="">-- Select a client --</option>
                    {clients.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  <p className={styles.optionHint}>
                    {selectedClientId
                      ? `Products will be matched against ${clients.find(c => c.id === selectedClientId)?.name}'s catalog. Missing products can be created.`
                      : 'Select a client to scope the import and enable product creation'}
                  </p>
                </div>

                <div className={styles.optionGroup}>
                  <label className={styles.optionLabel}>Import Format</label>
                  <select
                    value={importPreset}
                    onChange={(e) => setImportPreset(e.target.value as ImportPreset)}
                    className={styles.presetSelect}
                  >
                    <option value="auto">🔍 Auto-Detect</option>
                    <option value="microsoft">🪟 Microsoft Store (Partner Center)</option>
                    <option value="steam">🎮 Steam (Steamworks)</option>
                    <option value="generic">📄 Generic CSV</option>
                  </select>
                  <p className={styles.optionHint}>
                    {importPreset === 'auto' && 'Automatically detect format from column headers'}
                    {importPreset === 'microsoft' && 'Xbox / Windows Store Partner Center exports'}
                    {importPreset === 'steam' && 'Steam partner portal exports'}
                    {importPreset === 'generic' && 'Standard CSV with flexible column names'}
                  </p>
                </div>

                <div className={styles.optionGroup}>
                  <label className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => setSkipDuplicates(e.target.checked)}
                    />
                    <span className={styles.checkboxText}>
                      <strong>Append Mode</strong> — Skip rows that already exist in database
                    </span>
                  </label>
                  <p className={styles.optionHint}>
                    {skipDuplicates
                      ? 'Duplicates (same product/platform/dates) will be skipped automatically'
                      : 'Duplicates will show as warnings but still be imported'}
                  </p>
                </div>
              </div>

              <div
                className={`${styles.dropzone} ${isDragActive ? styles.dropzoneActive : ''}`}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
              >
                <input
                  type="file"
                  accept=".csv,.tsv,.txt"
                  onChange={handleFileSelect}
                  className={styles.fileInput}
                  id="file-upload"
                />
                <label htmlFor="file-upload" className={styles.dropzoneLabel}>
                  <div className={styles.uploadIcon}>{isDragActive ? '📥' : '📁'}</div>
                  <p className={styles.uploadText}>
                    {isDragActive ? 'Drop your file here!' : 'Click to select a CSV file or drag and drop'}
                  </p>
                  <p className={styles.uploadHint}>
                    Supported formats: .csv, .tsv
                  </p>
                </label>
              </div>

              <div className={styles.templateInfo}>
                <h4>Expected Columns</h4>
                <p>Your CSV should include these columns (names are flexible):</p>
                <ul>
                  <li><strong>Product/Game</strong> - Product name (must match existing products)</li>
                  <li><strong>Platform</strong> - Steam, PlayStation, Xbox, Nintendo, Epic, Microsoft</li>
                  <li><strong>Start Date</strong> - Sale start date (various formats supported)</li>
                  <li><strong>End Date</strong> - Sale end date</li>
                  <li><em>Discount %</em> - Optional discount percentage</li>
                  <li><em>Sale Name</em> - Optional sale/campaign name</li>
                  <li><em>Status</em> - Optional: Drafted, Submitted, Approved, Live, Ended or Denied</li>
                  <li><em>Notes</em> - Optional comments. For a denied sale this is the reason</li>
                </ul>
              </div>
            </div>
          )}

          {/* Step 2: Column Mapping */}
          {step === 'mapping' && (
            <div className={styles.mappingStep}>
              {detectedPreset && (
                <div className={styles.detectedFormat}>
                  <span className={styles.detectedLabel}>Detected Format:</span>
                  <span className={styles.detectedValue}>
                    {detectedPreset === 'microsoft' && '🪟 Microsoft Store'}
                    {detectedPreset === 'steam' && '🎮 Steam'}
                    {detectedPreset === 'generic' && '📄 Generic CSV'}
                  </span>
                  {skipDuplicates && (
                    <span className={styles.appendBadge}>Append Mode Active</span>
                  )}
                </div>
              )}
              <p className={styles.mappingHint}>
                Map your CSV columns to the required fields. We&apos;ve auto-detected what we could.
              </p>

              <div className={styles.mappingGrid}>
                <div className={styles.mappingRow}>
                  <label>Product/Game <span className={styles.required}>*</span></label>
                  <select
                    value={mapping.product}
                    onChange={e => handleMappingChange('product', e.target.value)}
                  >
                    <option value="">-- Select column --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>Platform <span className={styles.required}>*</span></label>
                  <select
                    value={mapping.platform}
                    onChange={e => handleMappingChange('platform', e.target.value)}
                  >
                    <option value="">-- Select column --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>Start Date <span className={styles.required}>*</span></label>
                  <select
                    value={mapping.startDate}
                    onChange={e => handleMappingChange('startDate', e.target.value)}
                  >
                    <option value="">-- Select column --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>End Date <span className={styles.required}>*</span></label>
                  <select
                    value={mapping.endDate}
                    onChange={e => handleMappingChange('endDate', e.target.value)}
                  >
                    <option value="">-- Select column --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>Date Format <span className={styles.required}>*</span></label>
                  <select
                    value={dateFormat}
                    onChange={e => setDateFormat(e.target.value as DateFormatPreference)}
                  >
                    <option value="eu">DD/MM/YYYY (European)</option>
                    <option value="us">MM/DD/YYYY (US)</option>
                    <option value="iso">YYYY-MM-DD (ISO)</option>
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>Discount %</label>
                  <select
                    value={mapping.discount}
                    onChange={e => handleMappingChange('discount', e.target.value)}
                  >
                    <option value="">-- Not mapped --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>Sale Name</label>
                  <select
                    value={mapping.saleName}
                    onChange={e => handleMappingChange('saleName', e.target.value)}
                  >
                    <option value="">-- Not mapped --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>Status</label>
                  <select
                    value={mapping.status}
                    onChange={e => handleMappingChange('status', e.target.value)}
                  >
                    <option value="">-- Not mapped --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.mappingRow}>
                  <label>Notes/Comments</label>
                  <select
                    value={mapping.notes}
                    onChange={e => handleMappingChange('notes', e.target.value)}
                  >
                    <option value="">-- Not mapped --</option>
                    {headers.map(h => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className={styles.previewSample}>
                <h4>Sample Data (first 3 rows)</h4>
                <div className={styles.sampleTable}>
                  <table>
                    <thead>
                      <tr>
                        {headers.map(h => <th key={h}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {rawRows.slice(0, 3).map((row, idx) => (
                        <tr key={idx}>
                          {headers.map(h => <td key={h}>{row[h]}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Step 3: Preview */}
          {step === 'preview' && (
            <div className={styles.previewStep}>
              {skipDuplicates && invalidRows.some(r => r.errors.some(e => e.includes('Duplicate'))) && (
                <div className={styles.appendModeNotice}>
                  <span className={styles.appendModeIcon}>✓</span>
                  <span>Append Mode: Duplicates are being skipped automatically</span>
                </div>
              )}
              <div className={styles.previewSummary}>
                <div className={`${styles.summaryCard} ${styles.valid}`}>
                  <span className={styles.summaryValue}>{validRows.length}</span>
                  <span className={styles.summaryLabel}>Ready to import</span>
                </div>
                <div className={`${styles.summaryCard} ${styles.invalid}`}>
                  <span className={styles.summaryValue}>{invalidRows.length}</span>
                  <span className={styles.summaryLabel}>{skipDuplicates ? 'Skipped' : 'With errors'}</span>
                </div>
                <div className={`${styles.summaryCard} ${styles.warning}`}>
                  <span className={styles.summaryValue}>{warningRows.length}</span>
                  <span className={styles.summaryLabel}>With warnings</span>
                </div>
              </div>

              {/* Create Missing Products Section */}
              {onProductCreate && productsToCreate.size > 0 && selectedClientId && (
                <div className={styles.createProductsSection}>
                  <div className={styles.createProductsHeader}>
                    <h4>🆕 Create Missing Products</h4>
                    <p>These products were not found. Select the ones you want to create:</p>
                    {filteredGames.length === 0 ? (
                      <div className={styles.noGamesWarning}>
                        <span className={styles.warningIcon}>⚠️</span>
                        <span>No games found for this client. Please create a game first in the Product Manager.</span>
                      </div>
                    ) : (
                      <div className={styles.bulkGameSelect}>
                        <label>Assign all to game:</label>
                        <select
                          onChange={(e) => {
                            if (e.target.value) {
                              // Set all products to this game
                              const gameId = e.target.value
                              setProductsToCreate(prev => {
                                const newMap = new Map(prev)
                                newMap.forEach((product, key) => {
                                  const game = filteredGames.find(g => g.id === gameId)
                                  newMap.set(key, { ...product, gameId, gameName: game?.name || '' })
                                })
                                return newMap
                              })
                            }
                          }}
                          className={styles.gameSelect}
                        >
                          <option value="">-- Select game for all --</option>
                          {filteredGames.map(g => (
                            <option key={g.id} value={g.id}>{g.name}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                  {filteredGames.length > 0 && (
                    <>
                      <div className={styles.createProductsList}>
                        {Array.from(productsToCreate.entries()).map(([key, product]) => (
                          <div key={key} className={styles.createProductItem}>
                            <label className={styles.createProductCheckbox}>
                              <input
                                type="checkbox"
                                checked={selectedProductsToCreate.has(key)}
                                onChange={() => toggleProductSelection(key)}
                              />
                              <span className={styles.productName}>{product.name}</span>
                              <span className={styles.rowCountBadge}>{product.rowCount} row{product.rowCount > 1 ? 's' : ''}</span>
                            </label>
                            <select
                              value={product.gameId}
                              onChange={(e) => handleProductGameChange(key, e.target.value)}
                              className={styles.gameSelect}
                              disabled={!selectedProductsToCreate.has(key)}
                            >
                              <option value="">-- Select Game --</option>
                              {filteredGames.map(g => (
                                <option key={g.id} value={g.id}>{g.name}</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                      <button
                        className={styles.createProductsBtn}
                        onClick={handleCreateProducts}
                        disabled={selectedProductsToCreate.size === 0 || isCreatingProducts || Array.from(selectedProductsToCreate).some(k => !productsToCreate.get(k)?.gameId)}
                      >
                        {isCreatingProducts ? 'Creating...' : `Create ${selectedProductsToCreate.size} Product${selectedProductsToCreate.size !== 1 ? 's' : ''} & Re-process`}
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Create Missing Platforms Section */}
              {onPlatformCreate && platformsToCreate.size > 0 && (
                <div className={styles.createProductsSection}>
                  <div className={styles.createProductsHeader}>
                    <h4>🆕 Create Missing Platforms</h4>
                    <p>These platforms were not found in the system. Select the ones you want to create:</p>
                  </div>
                  <div className={styles.createProductsList}>
                    {Array.from(platformsToCreate.entries()).map(([key, platform]) => (
                      <div key={key} className={styles.createProductItem}>
                        <label className={styles.createProductCheckbox}>
                          <input
                            type="checkbox"
                            checked={selectedPlatformsToCreate.has(key)}
                            onChange={() => togglePlatformSelection(key)}
                          />
                          <span className={styles.productName}>{platform.name}</span>
                          <span className={styles.rowCountBadge}>{platform.rowCount} row{platform.rowCount > 1 ? 's' : ''}</span>
                        </label>
                      </div>
                    ))}
                  </div>
                  <button
                    className={styles.createProductsBtn}
                    onClick={handleCreatePlatforms}
                    disabled={selectedPlatformsToCreate.size === 0 || isCreatingPlatforms}
                  >
                    {isCreatingPlatforms ? 'Creating...' : `Create ${selectedPlatformsToCreate.size} Platform${selectedPlatformsToCreate.size !== 1 ? 's' : ''} & Re-process`}
                  </button>
                </div>
              )}

              {invalidRows.length > 0 && (
                <div className={styles.errorList}>
                  <h4>Rows with Errors (will be skipped)</h4>
                  <p className={styles.errorHint}>
                    These may be header rows, month separators, or rows with missing/invalid data.
                  </p>
                  <div className={styles.errorRows}>
                    {invalidRows.slice(0, 10).map(row => (
                      <div key={row.rowIndex} className={styles.errorRow}>
                        <span className={styles.rowNumber}>Row {row.rowIndex}</span>
                        <span className={styles.rowErrors}>
                          {row.errors.join('; ')}
                        </span>
                      </div>
                    ))}
                    {invalidRows.length > 10 && (
                      <div className={styles.moreErrors}>
                        ...and {invalidRows.length - 10} more rows with errors
                      </div>
                    )}
                  </div>
                </div>
              )}

              {validRows.length > 0 && (
                <div className={styles.validList}>
                  <h4>Sales to Import ({validRows.length})</h4>
                  <div className={styles.validTable}>
                    <table>
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Platform</th>
                          <th>Start</th>
                          <th>End</th>
                          <th>Discount</th>
                          <th>Name</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {validRows.slice(0, 20).map(row => {
                          const product = products.find(p => p.id === row.productId)
                          const platform = platforms.find(p => p.id === row.platformId)
                          return (
                            <tr key={row.rowIndex} className={row.warnings.length > 0 ? styles.hasWarning : ''}>
                              <td>{product?.name || 'Unknown'}</td>
                              <td>
                                <span 
                                  className={styles.platformDot}
                                  style={{ backgroundColor: platform?.color_hex }}
                                />
                                {platform?.name}
                              </td>
                              <td>{row.startDate}</td>
                              <td>{row.endDate}</td>
                              <td>{row.discountPercentage ? `${row.discountPercentage}%` : '-'}</td>
                              <td>{row.saleName || '-'}</td>
                              <td>
                                {stageLabel(row.stage)}
                                {row.warnings.length > 0 && (
                                  <span className={styles.warningIcon} title={row.warnings.join('\n')}> ⚠️</span>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    {validRows.length > 20 && (
                      <div className={styles.moreRows}>
                        ...and {validRows.length - 20} more sales
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className={styles.footer}>
          {step !== 'upload' && (
            <button className={styles.backBtn} onClick={handleBack}>
              ← Back
            </button>
          )}
          
          <div className={styles.footerRight}>
            <button className={styles.cancelBtn} onClick={onClose}>
              Cancel
            </button>
            
            {step === 'mapping' && (
              <button 
                className={styles.primaryBtn}
                onClick={processRows}
                disabled={!mapping.product || !mapping.platform || !mapping.startDate || !mapping.endDate}
              >
                Preview Import →
              </button>
            )}
            
            {step === 'preview' && (
              <button 
                className={styles.primaryBtn}
                onClick={handleImport}
                disabled={validRows.length === 0 || isImporting}
              >
                {isImporting ? 'Importing...' : `Import ${validRows.length} Sales`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
