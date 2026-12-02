import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  UploadNewVersionOffer,
  UploadedModelRetrainNotice,
  newVersionHref,
} from '../upload-new-version'

/** MODEL-IMPORT-006/008. Both kinds of model can take an uploaded file as
 *  their next version; only an uploaded live version loses Retrain. */

describe('upload a new version', () => {
  it('links to Create Model fixed to this model', () => {
    expect(newVersionHref('m 1', 'ws/1')).toBe(
      '/models/create?newVersionOf=m%201&workspaceId=ws%2F1',
    )
  })

  it('is offered beside Retrain for a model trained here', () => {
    render(<UploadNewVersionOffer modelId="m-1" workspaceId="ws-1" />)
    expect(
      screen.getByRole('link', { name: /Upload a new version/ }),
    ).toHaveAttribute('href', newVersionHref('m-1', 'ws-1'))
    expect(screen.getByText(/same lab tag/)).toBeInTheDocument()
  })

  it('replaces Retrain when the live version was uploaded', () => {
    render(<UploadedModelRetrainNotice modelId="m-1" workspaceId="ws-1" />)
    expect(screen.getByText(/not retrained here/)).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /Upload a new version/ }),
    ).toHaveAttribute('href', newVersionHref('m-1', 'ws-1'))
  })
})
