import {
  NavigationContainer,
  TabActions,
  TabRouter,
  createNavigatorFactory,
  useNavigationBuilder,
  type ParamListBase,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
} from '@react-navigation/native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useRef } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  TabReselectActiveContext,
  scrollTargetToTop,
  useScrollToTopOnTabReselect,
  useTabReselect,
} from '@/components/tab-pager/use-tab-reselect';

/**
 * A bare tab navigator whose bar does what `TabPagerView.handleSelectPage`
 * does: emit `tabPress` to the tapped route, then jump only if it was not
 * already focused. Every screen stays mounted, as in the pager.
 */
function TestTabNavigator({ children }: { children: React.ReactNode }) {
  const { state, navigation, descriptors, NavigationContent } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    object,
    { tabPress: { canPreventDefault: true; data: undefined } }
  >(TabRouter, { children });
  return (
    <NavigationContent>
      {state.routes.map((route, index) => (
        <Pressable
          key={`tab-${route.key}`}
          onPress={() => {
            const event = navigation.emit({ canPreventDefault: true, target: route.key, type: 'tabPress' });
            if (index !== state.index && !event.defaultPrevented) {
              navigation.dispatch({ ...TabActions.jumpTo(route.name), target: state.key });
            }
          }}
          testID={`tab-${route.name}`}
        />
      ))}
      {state.routes.map((route) => (
        <View key={route.key}>{descriptors[route.key]!.render()}</View>
      ))}
    </NavigationContent>
  );
}
const createTestTabs = createNavigatorFactory(TestTabNavigator);

function Reselectable({ name, onReselect }: { name: string; onReselect: (name: string) => void }) {
  useTabReselect(() => onReselect(name));
  return <Text>{name}</Text>;
}

function renderTabs(onReselect: (name: string) => void) {
  const Tabs = createTestTabs();
  render(
    <NavigationContainer>
      <Tabs.Navigator>
        <Tabs.Screen name="home">{() => <Reselectable name="home" onReselect={onReselect} />}</Tabs.Screen>
        <Tabs.Screen name="profile">{() => <Reselectable name="profile" onReselect={onReselect} />}</Tabs.Screen>
      </Tabs.Navigator>
    </NavigationContainer>,
  );
}

describe('useTabReselect', () => {
  it('fires only when the tapped tab was already the focused one', () => {
    const onReselect = jest.fn();
    renderTabs(onReselect);

    // Switching tabs is not a reselect.
    fireEvent.press(screen.getByTestId('tab-profile'));
    expect(onReselect).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('tab-profile'));
    expect(onReselect).toHaveBeenCalledTimes(1);
    expect(onReselect).toHaveBeenLastCalledWith('profile');

    fireEvent.press(screen.getByTestId('tab-home'));
    expect(onReselect).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('tab-home'));
    expect(onReselect).toHaveBeenCalledTimes(2);
    expect(onReselect).toHaveBeenLastCalledWith('home');
  });

  it('stays quiet for a hidden sub-page', () => {
    const onReselect = jest.fn();
    const Tabs = createTestTabs();
    render(
      <NavigationContainer>
        <Tabs.Navigator>
          <Tabs.Screen name="home">
            {() => (
              <>
                <TabReselectActiveContext.Provider value>
                  <Reselectable name="overview" onReselect={onReselect} />
                </TabReselectActiveContext.Provider>
                <TabReselectActiveContext.Provider value={false}>
                  <Reselectable name="social" onReselect={onReselect} />
                </TabReselectActiveContext.Provider>
              </>
            )}
          </Tabs.Screen>
        </Tabs.Navigator>
      </NavigationContainer>,
    );
    fireEvent.press(screen.getByTestId('tab-home'));
    expect(onReselect).toHaveBeenCalledTimes(1);
    expect(onReselect).toHaveBeenCalledWith('overview');
  });

  it('is a no-op outside a navigator', () => {
    const onReselect = jest.fn();
    expect(() => render(<Reselectable name="loose" onReselect={onReselect} />)).not.toThrow();
  });
});

describe('useScrollToTopOnTabReselect', () => {
  it('scrolls the list to its rest offset, animated', () => {
    const scrollToOffset = jest.fn();
    function List() {
      const ref = useRef({ scrollToOffset });
      useScrollToTopOnTabReselect(ref, -47);
      return null;
    }
    const Tabs = createTestTabs();
    render(
      <NavigationContainer>
        <Tabs.Navigator>
          <Tabs.Screen component={List} name="home" />
        </Tabs.Navigator>
      </NavigationContainer>,
    );
    act(() => {
      fireEvent.press(screen.getByTestId('tab-home'));
    });
    expect(scrollToOffset).toHaveBeenCalledWith({ animated: true, offset: -47 });
  });

  it('drives a ScrollView with scrollTo and tolerates a missing ref', () => {
    const scrollTo = jest.fn();
    scrollTargetToTop({ scrollTo });
    expect(scrollTo).toHaveBeenCalledWith({ animated: true, y: 0 });
    expect(() => scrollTargetToTop(null)).not.toThrow();
  });
});
