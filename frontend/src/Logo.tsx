export function Logo() {
  return (
    <>
      <span className="brand-mark" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path
            d="M4.5 2.5V13.5M4.5 8H9.5C10.8807 8 12 6.88071 12 5.5V4"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="3.5" r="1.5" fill="currentColor" />
          <path
            d="M8.5 11.5L11.5 11.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="brand-wordmark">forgeflow</span>
    </>
  )
}
