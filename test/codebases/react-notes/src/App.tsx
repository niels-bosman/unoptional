import { lazy, StrictMode, Suspense, useState } from 'react'
import { Sidebar } from './pages/Sidebar'

const Home = lazy(() => import('./pages/Home'))

export const App = () => {
	const [folder, setFolder] = useState('inbox')

	return (
		<StrictMode>
			<Sidebar folders={['inbox', 'archive']} active={folder} onSelect={setFolder} />
			<Suspense fallback={null}>
				<Home folder={folder} />
			</Suspense>
		</StrictMode>
	)
}
