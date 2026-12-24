import React from 'react';
import {fireEvent, render} from '@testing-library/react-native';

import {hondaBTU} from '../../../native/hondaBTU';
import {HondaPanel} from '../HondaPanel';

jest.mock('../../../native/hondaBTU', () => ({
  hondaBTU: {
    observe: jest.fn(),
    setEnabled: jest.fn(),
    setAllowTap: jest.fn(),
    testVoice: jest.fn(),
    setThreshold: jest.fn(),
  },
}));

it('shows the native snapshot and forwards switch and threshold changes', () => {
  const unsubscribe = jest.fn();
  jest.mocked(hondaBTU.observe).mockImplementation(receive => {
    receive({
      enabled: true,
      device: 'HONDA BTU F7EB',
      state: 'Ready',
      packet: '04',
      gesture: 'ENT long',
      threshold: 600,
      allowTap: false,
      count: 2,
      recent: ['#2   04   +700 ms', '#1   04   first'],
    });
    return unsubscribe;
  });
  const {getByText, getByLabelText, unmount} = render(<HondaPanel />);
  expect(getByText('Ready')).toBeTruthy();
  expect(getByText(/hex.*04/)).toBeTruthy();
  expect(getByText(/ENT long/)).toBeTruthy();
  fireEvent.press(getByText('+ 100'));
  expect(hondaBTU.setThreshold).toHaveBeenCalledWith(700);
  fireEvent(
    getByLabelText('Connect Honda handlebar switches'),
    'valueChange',
    false,
  );
  expect(hondaBTU.setEnabled).toHaveBeenCalledWith(false);
  expect(getByText(/700 ms/)).toBeTruthy();
  fireEvent(getByLabelText('Also trigger on tap'), 'valueChange', true);
  expect(hondaBTU.setAllowTap).toHaveBeenCalledWith(true);
  fireEvent.press(getByText('Test voice'));
  expect(getByText(/Chat is not listening/)).toBeTruthy();
  jest.mocked(hondaBTU.testVoice).mockReturnValue(true);
  fireEvent.press(getByText('Test voice'));
  expect(getByText(/Voice request sent/)).toBeTruthy();
  unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
