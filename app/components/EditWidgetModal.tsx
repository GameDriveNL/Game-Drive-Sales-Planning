'use client'

import { useState } from 'react'
import type { DashboardWidget } from '@/app/analytics/types'
import styles from '@/app/analytics/page.module.css'

interface EditWidgetModalProps {
  widget: DashboardWidget
  onClose: () => void
  onSave: (widget: DashboardWidget) => void
}

export default function EditWidgetModal({ widget, onClose, onSave }: EditWidgetModalProps) {
  const [title, setTitle] = useState(widget.title)
  const [widgetType, setWidgetType] = useState(widget.type)
  const [chartType, setChartType] = useState(widget.config.chartType || (widget.type === 'pie' ? 'pie' : 'bar'))
  const [statKey, setStatKey] = useState(widget.config.statKey || 'totalRevenue')
  const handleSave = () => {
    const updatedWidget: DashboardWidget = {
      ...widget,
      type: widgetType,
      title,
      config: {
        ...widget.config,
        ...(widgetType === 'stat' ? { statKey } : {}),
        ...(widgetType === 'chart' ? { chartType } : {}),
      }
    }
    onSave(updatedWidget)
  }

  const widgetTypeOptions = [
    { value: 'stat', label: 'Stat Card', description: 'Display a single metric' },
    { value: 'chart', label: 'Chart', description: 'Revenue or units over time' },
    { value: 'pie', label: 'Pie Chart', description: 'Revenue breakdown by product' },
    { value: 'region', label: 'Region Breakdown', description: 'Revenue by geographic region' },
    { value: 'countries', label: 'Top Countries', description: 'Revenue by country' },
    { value: 'world-map', label: 'World Map', description: 'Geographic revenue heatmap' },
    { value: 'table', label: 'Period Table', description: 'Compare sale vs regular periods' },
    { value: 'sale-comparison', label: 'Sale Performance', description: 'Sale vs regular analysis' },
    { value: 'heatmap', label: 'Heatmap', description: 'Activity heatmap visualization' }
  ]

  const statOptions = [
    { value: 'totalRevenue', label: 'Total Revenue' },
    { value: 'totalUnits', label: 'Total Units' },
    { value: 'avgDailyRevenue', label: 'Average Daily Revenue' },
    { value: 'avgDailyUnits', label: 'Average Daily Units' },
    { value: 'refundRate', label: 'Refund Rate' }
  ]

  const chartTypeOptions = [
    { value: 'bar', label: 'Bar Chart' },
    { value: 'line', label: 'Line Chart' },
    { value: 'pie', label: 'Pie Chart' },
    { value: 'area', label: 'Area Chart' },
    { value: 'donut', label: 'Donut Chart' },
    { value: 'horizontal-bar', label: 'Horizontal Bar' },
    { value: 'stacked-bar', label: 'Stacked Bar' }
  ]

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h2 className={styles.modalTitle}>Edit Widget</h2>
          <button className={styles.modalClose} onClick={onClose}>
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className={styles.modalContent}>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Widget Title</label>
            <input
              type="text"
              className={styles.formInput}
              placeholder="Enter widget title..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          {widgetType === 'stat' && (
            <div className={styles.formGroup}>
              <label className={styles.formLabel}>Metric</label>
              <select
                className={styles.formInput}
                value={statKey}
                onChange={(e) => setStatKey(e.target.value)}
              >
                {statOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          )}

          {widgetType === 'chart' && (
            <>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Chart Type</label>
                <select
                  className={styles.formInput}
                  value={chartType}
                  onChange={(e) => setChartType(e.target.value as 'bar' | 'line' | 'pie')}
                >
                  {chartTypeOptions.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className={styles.formGroup} style={{ marginTop: '24px' }}>
            <label className={styles.formLabel}>Widget Type</label>
            <select
              className={styles.formInput}
              value={widgetType}
              onChange={(e) => setWidgetType(e.target.value as any)}
            >
              {widgetTypeOptions.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} - {opt.description}
                </option>
              ))}
            </select>
            <p style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
              Change the widget type to convert between different visualizations
            </p>
          </div>
        </div>

        <div className={styles.modalFooter}>
          <button className={styles.cancelButton} onClick={onClose}>Cancel</button>
          <button className={styles.importSubmitButton} onClick={handleSave}>
            Save Changes
          </button>
        </div>
      </div>
    </div>
  )
}
