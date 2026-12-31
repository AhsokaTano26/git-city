import { useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Landmark } from '../city/roles.ts'
import { places } from '../city/roles.ts'
import { symbols } from '../city/symbols.ts'
import { palette } from '../city/layout.ts'

export function PlaceSymbol({ kind }: { kind: Landmark }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className="place-symbol"
      aria-hidden
      style={{ color: palette[places[kind].style].dot }}
    >
      <path d={symbols[kind]} />
    </svg>
  )
}

export function IconButton({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className={'icon ' + className} title={label} aria-label={label} {...rest}>
      {children}
    </button>
  )
}

export function WalkIcon() {
  return (
    <svg width="23" height="23" fill="none" viewBox="0 0 24 24" aria-hidden>
      <circle cx="14.5" cy="3.25" r="2.3" fill="currentColor" />
      <path
        d="m4.8 12.5.9-4 5-1.9c1.4-.5 2.6.3 3.1 1.3l1.7 3.3 4 1M11.7 7 9 15.2 4.5 21M10.3 12.4l5.2 3.6 1.8 5.2"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function Dialog({
  title,
  close,
  children,
  className = '',
}: {
  title: string
  close: () => void
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    node.showModal()
    // A closed dialog is inert. Focus the field only after it has been shown.
    node.querySelector<HTMLInputElement>('input:not([type="checkbox"])')?.focus({ preventScroll: true })
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'dialog ' + className}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <IconButton label="关闭" onClick={close}>
            <X size={20} />
          </IconButton>
        </header>
        {children}
      </div>
    </dialog>
  )
}
