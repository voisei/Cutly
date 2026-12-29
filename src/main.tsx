import { createRoot } from 'react-dom/client';
import { App } from './App';
import './fonts';
import './styles.css';

// 패널 밖에 파일을 떨어뜨렸을 때 브라우저가 그 파일로 이동해 작업이 사라지는 것을 막는다.
for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, (e) => e.preventDefault());

createRoot(document.getElementById('root')!).render(<App />);
