# Flex

Flex is an optional block of time that is used to separate two episodes of television. One reason to use Flex time is to create commercial breaks after each episode to simulate traditional television.

There are a few ways to create Flex time such as Time Slots. When you have Flex time but no Filler Content configured, the Channel Fallback shown in the screenshot below will be used. You can optionally select the upload button to choose your own custom fallback image.

The fallback plays silence unless you set a **Soundtrack**. Select the upload button to store an audio file on the Tunarr server, or enter an `http(s)` URL to an audio file. The soundtrack loops for as long as the fallback plays.

Please see the [Filler Lists page](/configure/library/filler) for details on creating your first list. 

![The Channel Fallback settings](/assets/flex-filler-content.png)

Once you have a Filler list created, you can select the list you'd like to use on a particular channel.

![Adding a filler list on the Flex tab](/assets/channels-flex-filler.png)

Once you have a Filler list added to a channel, it will only be used when there is Flex time scheduled, such as when using [Time Slots](/configure/scheduling/time-slots) with the Pad Times feature. 