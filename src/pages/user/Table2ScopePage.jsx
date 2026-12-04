import { Navigate, useParams } from 'react-router-dom'
export default function Table2ScopePage() {
  const { id } = useParams()
  return <Navigate to={`/submission/${id}/table1`} replace />
}
