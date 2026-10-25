import React from 'react'
import './styles.css'

export const metadata = {
  description: 'Our family, together in one place.',
  title: 'Family Wiki',
}

export default async function RootLayout(props: { children: React.ReactNode }) {
  const { children } = props

  return (
    <html lang="en">
      <body>
        <main>{children}</main>
      </body>
    </html>
  )
}
