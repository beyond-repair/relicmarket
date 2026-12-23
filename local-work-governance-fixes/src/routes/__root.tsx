import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import { Footer, Header, MarketNotice } from '../components/site'
import { getMarketStatus, getMe } from '../server/fn'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  loader: async () => {
    const [me, market] = await Promise.all([getMe(), getMarketStatus()])
    return { me, market }
  },
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'RelicMarket' },
      { name: 'description', content: 'A marketplace for memorabilia, collectibles, antiques, and vintage things.' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
})

function RootLayout() {
  const { me, market } = Route.useLoaderData()
  return (
    <>
      <Header me={me} />
      <MarketNotice status={market} />
      <main>
        <Outlet />
      </main>
      <Footer market={market} />
    </>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
