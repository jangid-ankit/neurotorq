import React from 'react';
import {fireEvent, render} from '@testing-library/react-native';

import {hondaBTU} from '../../../native/hondaBTU';
import {HondaPanel} from '../HondaPanel';

jest.mock('../../../native/hondaBTU', () => ({
  hondaBTU: {
    rideSupported: true,
    observe: jest.fn(),
    setEnabled: jest.fn(),
    requestPhoneMode: jest.fn(),
    setAllowTap: jest.fn(),
    testVoice: jest.fn(),
  },
}));

it('shows the native snapshot and forwards switch and ride requests', () => {
  const unsubscribe = jest.fn();
  jest.mocked(hondaBTU.observe).mockImplementation(receive => {
    receive({
      enabled: true,
      device: 'HONDA BTU F7EB',
      state: 'Ready',
      packet: '04',
      gesture: 'ENT short',
      allowTap: true,
      count: 2,
      recent: ['#2   04   +700 ms', '#1   04   first'],
    });
    return unsubscribe;
  });
  const {getByText, getByLabelText, unmount} = render(<HondaPanel />);
  expect(getByText('Ready')).toBeTruthy();
  expect(getByText(/hex.*04/)).toBeTruthy();
  expect(getByText(/ENT short/)).toBeTruthy();
  fireEvent.press(getByText('Start ride voice'));
  expect(hondaBTU.testVoice).toHaveBeenCalledWith(true);
  fireEvent(
    getByLabelText('Connect Honda handlebar switches'),
    'valueChange',
    false,
  );
  expect(hondaBTU.setEnabled).toHaveBeenCalledWith(false);
  expect(getByText(/700 ms/)).toBeTruthy();
  fireEvent(getByLabelText('Voice on ENT tap'), 'valueChange', true);
  expect(hondaBTU.setAllowTap).toHaveBeenCalledWith(true);
  fireEvent.press(getByText('Test voice'));
  expect(getByText(/Chat is not listening/)).toBeTruthy();
  jest.mocked(hondaBTU.testVoice).mockReturnValue(true);
  fireEvent.press(getByText('Test voice'));
  expect(getByText(/Voice request sent/)).toBeTruthy();
  unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it('waits for an explicit mode request after connection', () => {
  jest.mocked(hondaBTU.observe).mockImplementation(receive => {
    receive({
      enabled: true,
      device: 'HONDA BTU F7EB',
      state: 'Connected · ENT registered',
      canRequestMode: true,
      packet: '—',
      gesture: '—',
      allowTap: true,
      count: 0,
      recent: [],
    });
    return jest.fn();
  });
  const {getByText} = render(<HondaPanel />);
  expect(hondaBTU.requestPhoneMode).not.toHaveBeenCalled();
  expect(getByText('Start ride voice')).toBeDisabled();
  fireEvent.press(getByText('Request phone mode'));
  expect(hondaBTU.requestPhoneMode).toHaveBeenCalledTimes(1);
});
