import React from 'react';

import {render} from '../../../../../jest/test-utils';
import {FABGroup} from '../FABGroup';

describe('FABGroup', () => {
  const mockOnAddHFModel = jest.fn();
  const mockOnAddLocalModel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the FAB group', () => {
    const {getByTestId} = render(
      <FABGroup
        onAddHFModel={mockOnAddHFModel}
        onAddLocalModel={mockOnAddLocalModel}
      />,
      {withNavigation: true},
    );

    expect(getByTestId('fab-group')).toBeTruthy();
  });

  it('renders both action buttons (HF and local)', () => {
    const {getByTestId} = render(
      <FABGroup
        onAddHFModel={mockOnAddHFModel}
        onAddLocalModel={mockOnAddLocalModel}
      />,
      {withNavigation: true},
    );

    expect(getByTestId('hf-fab', {includeHiddenElements: true})).toBeTruthy();
    expect(
      getByTestId('local-fab', {includeHiddenElements: true}),
    ).toBeTruthy();
  });

  it('renders accessibility labels for all actions', () => {
    const {getByLabelText} = render(
      <FABGroup
        onAddHFModel={mockOnAddHFModel}
        onAddLocalModel={mockOnAddLocalModel}
      />,
      {withNavigation: true},
    );

    expect(
      getByLabelText('Add from Hugging Face', {includeHiddenElements: true}),
    ).toBeTruthy();
    expect(
      getByLabelText('Add Local Model', {includeHiddenElements: true}),
    ).toBeTruthy();
  });
});
