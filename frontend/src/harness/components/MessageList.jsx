import React, { useLayoutEffect, useRef, useState } from 'react';
import { ActionButton, ProgressCircle, Text } from '@react-spectrum/s2';
import Cloud from '@react-spectrum/s2/icons/Cloud';
import Image from '@react-spectrum/s2/icons/Image';
import GlobeGrid from '@react-spectrum/s2/icons/GlobeGrid';
import ChartTrend from '@react-spectrum/s2/icons/ChartTrend';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import ChevronRight from '@react-spectrum/s2/icons/ChevronRight';
import ChatMessage from './ChatMessage';

const isNearBottom = node => node.scrollHeight - node.scrollTop - node.clientHeight < 96;
const suggestions = [
  { icon: Cloud, title: 'Explore rainfall changes', prompt: 'Analyze rainfall changes in the current map area over the past week. Include data sources and observation dates.' },
  { icon: Image, title: 'Explore satellite imagery', prompt: 'Find the latest available Sentinel-2 imagery for the current map area and display a true-color layer.' },
  { icon: ChartTrend, title: 'Map recent flooding', prompt: 'Map potential flooding in the selected analysis area over the past week. If no analysis area is selected, use the current map view. Include the data sources and observation dates, and note any coverage gaps.' },
];
export default function MessageList({ items, loading, reconnecting, onSuggest, onFocusLayer }) {
  const scroll = useRef(null);
  const content = useRef(null);
  const follow = useRef(true);
  const previousTop = useRef(0);
  const [atBottom, setAtBottom] = useState(true);
  const jump = () => {
    const node = scroll.current;
    if (node) { node.scrollTop = node.scrollHeight; previousTop.current = node.scrollTop; }
    follow.current = true;
    setAtBottom(true);
  };
  const hasMessages = items.length > 0;
  useLayoutEffect(() => {
    if (!hasMessages) {
      follow.current = true;
      previousTop.current = 0;
      scroll.current.scrollTop = 0;
    } else if (follow.current) jump();
  }, [items, hasMessages]);
  useLayoutEffect(() => {
    if (!hasMessages || typeof ResizeObserver === 'undefined' || !content.current) return undefined;
    const observer = new ResizeObserver(() => { if (follow.current) jump(); });
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [hasMessages]);
  return <div className="agent-message-region">
    <div className="agent-message-scroller harness-conversation" ref={scroll} role="log" aria-label="Conversation messages" aria-live="off"
      onWheel={event => { if (hasMessages && event.deltaY < 0) { follow.current = false; setAtBottom(false); } }}
      onScroll={() => {
        if (!hasMessages) return;
        const node = scroll.current;
        follow.current = node.scrollTop >= previousTop.current && isNearBottom(node);
        previousTop.current = node.scrollTop;
        setAtBottom(follow.current);
      }}>
      <div className="agent-message-content" ref={content}>
        {loading ? <div className="agent-loading"><ProgressCircle size="S" isIndeterminate aria-label="Loading conversation" /><span role="status">Loading conversation…</span></div> : null}
        {!loading && !items.length ? <div className="agent-welcome">
          <div className="agent-welcome-heading">
            <span className="agent-explore-icon"><GlobeGrid size="XL" /></span>
            <h1>Where would you like to explore?</h1>
          </div>
          <p>Move the map to your area of interest.<br />Analyze natural hazards such as floods, wildfires, and landslides with AI, satellite data, and cloud computing.</p>
          <div className="agent-suggestions">{suggestions.map(item => <ActionButton key={item.title}
            size="L" onPress={() => onSuggest(item.prompt)} aria-label={item.title}>
            <Text><span className="agent-suggestion"><item.icon /><span>{item.title}</span><ChevronRight /></span></Text>
          </ActionButton>)}</div>
        </div> : null}
        {items.map(message => <ChatMessage key={message.role === 'assistant' && message.jobId ? `run-${message.jobId}` : message.id}
          message={message} reconnecting={reconnecting} onFocusLayer={onFocusLayer} />)}
      </div>
    </div>
    {!atBottom && items.length > 0 ? <div className="agent-jump"><ActionButton size="S" onPress={jump}><ChevronDown /><Text>Jump to latest</Text></ActionButton></div> : null}
  </div>;
}
